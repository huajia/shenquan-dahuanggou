"""Offline raster to editable vector parts. All coordinates are relative to the crop."""
import argparse
import io
import json
import math
import os
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image, ImageChops, ImageOps

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "work/path-trace/deps"))
import vtracer

SVG = "http://www.w3.org/2000/svg"


def isolate_subject(image, rect):
    x,y,w,h = rect
    pad = max(16,round(max(w,h)*.30))
    left,top = max(0,x-pad),max(0,y-pad)
    region = image.crop((left,top,min(image.width,x+w+pad),min(image.height,y+h+pad)))
    original_size = region.size
    region.thumbnail((1024,1024),Image.Resampling.LANCZOS)
    sx,sy = region.width/original_size[0],region.height/original_size[1]
    box = [(x-left)*sx,(y-top)*sy,(x+w-left-1)*sx,(y+h-top-1)*sy]
    worker = Path(os.environ.get("MOBILESAM_PYTHON",sys.executable))
    if not worker.is_file() or not os.environ.get("MOBILESAM_SOURCE") or not os.environ.get("MOBILESAM_CHECKPOINT"):
        raise ValueError("本机缺少 MobileSAM 环境，可关闭主体抠图使用普通描摹")
    data=io.BytesIO()
    region.convert("RGB").save(data,"PNG")
    try:
        run=subprocess.run([str(worker),"-B",str(Path(__file__).with_name("subject_mask.py")),*map(str,box)],
            input=data.getvalue(),capture_output=True,timeout=85,env={**os.environ,"TORCH_HOME":str(ROOT/"work/path-trace/torch")})
    except subprocess.TimeoutExpired as exc:
        raise ValueError("主体识别超时。可重新框选或关闭主体抠图。") from exc
    if run.returncode:
        print(run.stderr.decode("utf-8","replace")[-1200:],file=sys.stderr)
        raise ValueError("本地模型未能生成遮罩。可重新框选或关闭主体抠图。")
    mask=Image.open(io.BytesIO(run.stdout)).convert("L").resize(original_size,Image.Resampling.NEAREST)
    return mask.crop((x-left,y-top,x+w-left,y+h-top))


def trace(data, *, crop=None, mode="color", edge=1024, colors=16, threshold=150, subject=False, smooth_masks=False):
    if mode not in ("color", "ink", "alpha") or not 32 <= edge <= 4096 or not 2 <= colors <= 64 or not 0 <= threshold <= 255:
        raise ValueError("描摹参数超出范围")
    with Image.open(io.BytesIO(data)) as source:
        if source.format not in ("PNG", "JPEG", "WEBP") or source.width * source.height > 32_000_000:
            raise ValueError("请选择 3200 万像素以内的 PNG、JPG 或 WebP")
        image = ImageOps.exif_transpose(source).convert("RGBA")
    x, y, w, h = crop if crop is not None else (0, 0, *image.size)
    if min(x, y) < 0 or min(w, h) < 1 or x+w > image.width or y+h > image.height:
        raise ValueError("选区超出原图")
    if subject and crop is None:
        raise ValueError("请先框选要抠出的动物")
    mask = isolate_subject(image,(x,y,w,h)) if subject else None
    image = image.crop((x, y, x+w, y+h))
    if mask is not None:
        image.putalpha(ImageChops.multiply(mask,image.getchannel("A")))
    image.thumbnail((edge, edge), Image.Resampling.LANCZOS)
    # Guard antialias fringes and give the tracer transparent exterior pixels even at crop edges.
    alpha = image.getchannel("A").point(lambda v: 255 if v >= 128 else 0)
    result = {"width":w, "height":h, "sourceRect":[x,y,w,h], "anchor":[w/2,h], "parts":[]}
    if not alpha.getbbox():
        return result
    layers = []
    if mode == "alpha":
        if alpha.getextrema() == (255, 255):
            raise ValueError("整张选区不透明。此模式需要透明底素材；也可选彩色或深色线稿。")
        layers = [(None,"#443b32")]
    elif mode == "ink":
        ink = image.convert("L").point(lambda v: 255 if v <= threshold else 0)
        alpha = ImageChops.multiply(alpha, ink)
        layers = [(None,"#443b32")]
    else:
        # Train the palette on foreground pixels only. Trace each color separately:
        # generic color clustering merged eye and nose dots on small park animals.
        sample=image.crop(alpha.getbbox())
        sample.thumbnail((256,256),Image.Resampling.NEAREST)
        pixels=[p[:3] for p in sample.getdata() if p[3]>=128]
        if not pixels:
            pixels=[image.getpixel(alpha.getbbox()[:2])[:3]]
        strip=Image.new("RGB",(len(pixels),1))
        strip.putdata(pixels)
        palette=strip.quantize(colors=colors,kmeans=2,dither=Image.Dither.NONE)
        indexed=image.convert("RGB").quantize(palette=palette,dither=Image.Dither.NONE)
        table=indexed.getpalette()
        histogram=indexed.histogram(mask=alpha)
        indices=sorted((i for i,n in enumerate(histogram) if n),key=lambda i:-histogram[i])
        color=lambda i:"#%02x%02x%02x"%tuple(table[i*3:i*3+3])
        layers=[(None,color(indices[0]))]+[(i,color(i)) for i in indices[1:]]
    sx, sy = w/image.width, h/image.height
    # Curve fitting has pixel-sized tolerances. Refine small masks before fitting
    # so closely spaced eyes, toes and ear tips survive at their source scale.
    fit_scale = 3 if max(image.size)<=512 else 1
    for index,fill in layers:
        mask=alpha
        if index is not None:
            values=[0]*256
            values[index]=255
            mask=ImageChops.multiply(indexed.point(values,mode="L"),alpha)
        bounds=mask.getbbox()
        if not bounds:
            continue
        bw,bh=bounds[2]-bounds[0],bounds[3]-bounds[1]
        padded=Image.new("L",(bw+4,bh+4),255)
        padded.paste(ImageOps.invert(mask.crop(bounds)),(2,2))
        buf=io.BytesIO()
        if fit_scale>1:
            padded=padded.resize((padded.width*fit_scale,padded.height*fit_scale),
                Image.Resampling.BICUBIC if smooth_masks else Image.Resampling.NEAREST)
            if smooth_masks:
                padded=padded.point(lambda value: 255 if value>=128 else 0)
        padded.save(buf,"PNG")
        svg=vtracer.convert_raw_image_to_svg(buf.getvalue(),img_format="png",colormode="binary",
            mode="spline",filter_speckle=0,corner_threshold=60,length_threshold=3.5,path_precision=2)
        append_paths(result,svg,fill,sx/fit_scale,sy/fit_scale,(bounds[0]-2)*fit_scale,(bounds[1]-2)*fit_scale)
    return result


def append_paths(result, svg, fill, sx, sy, offset_x, offset_y):
    for path in ET.fromstring(svg).iter(f"{{{SVG}}}path"):
        transform = path.get("transform", "")
        dx = dy = 0
        if transform:
            match = re.fullmatch(r"translate\(([^()]+)\)", transform)
            if not match:
                raise ValueError("描摹器输出了未知坐标变换")
            values = [float(n) for n in re.split(r"[\s,]+", match[1].strip())]
            dx, dy = values if len(values) == 2 else (values[0], 0)
        matrix = [sx,0,0,sy,(dx+offset_x)*sx,(dy+offset_y)*sy]
        if not all(map(math.isfinite, matrix)):
            raise ValueError("路径坐标无效")
        result["parts"].append({"id":f"p{len(result['parts'])+1}", "fill":fill,
            "fillRule":"evenodd", "matrix":matrix, "d":path.attrib["d"]})


def svg_text(asset):
    root = ET.Element("svg", xmlns=SVG, width=str(asset["width"]), height=str(asset["height"]),
                      viewBox=f"0 0 {asset['width']} {asset['height']}")
    for part in asset["parts"]:
        ET.SubElement(root, "path", id=part["id"], d=part["d"], fill=part["fill"],
                      transform="matrix("+" ".join(map(str,part["matrix"]))+")", **{"fill-rule":part["fillRule"]})
    return ET.tostring(root, encoding="unicode")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path, help=".svg or .json")
    parser.add_argument("--crop", nargs=4, type=int, metavar=("X","Y","W","H"))
    parser.add_argument("--mode", choices=["color","ink","alpha"], default="color")
    parser.add_argument("--edge", type=int, default=1024)
    parser.add_argument("--colors", type=int, default=16)
    parser.add_argument("--threshold", type=int, default=150)
    parser.add_argument("--subject", action="store_true", help="Isolate the subject in --crop with local MobileSAM")
    args = parser.parse_args()
    if args.output.suffix.lower() not in (".svg",".json") or args.output.resolve()==args.input.resolve():
        parser.error("输出须为单独的 .svg 或 .json 文件")
    asset = trace(args.input.read_bytes(), crop=args.crop, mode=args.mode, edge=args.edge,
                  colors=args.colors, threshold=args.threshold, subject=args.subject)
    content = svg_text(asset) if args.output.suffix.lower()==".svg" else json.dumps(asset, separators=(",",":"))
    args.output.write_text(content, encoding="utf-8")
