"""Read named SVG part groups into editable, absolute Bézier contours for the rigging bench."""
import math
import re
import xml.etree.ElementTree as ET
from fontTools.misc.transform import Identity, Transform
from fontTools.pens.recordingPen import RecordingPen
from fontTools.pens.transformPen import TransformPen
from fontTools.svgLib.path import parse_path
from fontTools.svgLib.path.shapes import PathBuilder

NUMBER = r"[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?"
LABEL = "{http://www.inkscape.org/namespaces/inkscape}label"
SHAPES = {"path","rect","circle","ellipse","polygon","polyline","line"}
SKIP = {"defs","metadata","title","desc","namedview"}
tag = lambda element: element.tag.rsplit("}",1)[-1]

def numbers(text):
    if re.sub(NUMBER,"",text).strip(" ,\t\r\n"):
        raise ValueError("SVG 坐标须为数字")
    values = list(map(float,re.findall(NUMBER,text)))
    if not all(map(math.isfinite,values)):
        raise ValueError("SVG 坐标无效")
    return values

def matrix(text):
    result = Identity
    for name,params in re.findall(r"([a-zA-Z]+)\s*\(([^()]*)\)",text):
        p = numbers(params)
        if name=="matrix" and len(p)==6: item=Transform(*p)
        elif name=="translate" and len(p) in (1,2): item=Identity.translate(*p)
        elif name=="scale" and len(p) in (1,2): item=Identity.scale(*p)
        elif name=="rotate" and len(p) in (1,3):
            x,y=p[1:] if len(p)==3 else (0,0)
            item=Identity.translate(x,y).rotate(math.radians(p[0])).translate(-x,-y)
        elif name in ("skewX","skewY") and len(p)==1:
            a=math.radians(p[0])
            item=Identity.skew(a if name=="skewX" else 0,a if name=="skewY" else 0)
        else: raise ValueError("不支持的 SVG 变换 "+name)
        result=result.transform(item)
    if re.sub(r"([a-zA-Z]+)\s*\(([^()]*)\)","",text).strip(" ,\r\t\n"):
        raise ValueError("SVG 变换格式无效")
    return result

def read_layers(data):
    if b"<!DOCTYPE" in data.upper(): raise ValueError("请使用不带 DTD 的 SVG")
    root=ET.fromstring(data)
    if tag(root)!="svg": raise ValueError("请选择分层 SVG")
    vb=numbers(root.get("viewBox",""))
    if not vb: vb=[0,0,float(root.get("width","0").removesuffix("px")),float(root.get("height","0").removesuffix("px"))]
    if len(vb)!=4 or min(vb[2:])<=0: raise ValueError("SVG 需要有效的 viewBox 或宽高")
    x,y,w,h=vb
    def styles(el,inherited):
        s={**inherited,**el.attrib}
        for prop in el.get("style","").split(";"):
            if ":" in prop:
                key,val=prop.split(":",1);s[key.strip()]=val.strip()
        if any(s.get(k,"none")!="none" for k in ("stroke","clip-path","mask","filter")) or any(float(s.get(k,1))!=1 for k in ("fill-opacity","opacity")):
            raise ValueError("请先把描边、蒙版和透明效果展开为实色填充路径")
        return {k:s[k] for k in ("fill","fill-rule","display","visibility") if k in s}
    tags={"moveTo":"M","lineTo":"L","curveTo":"C","qCurveTo":"Q","closePath":"Z"}
    def visit(el,m,style,paths):
        kind=tag(el)
        if kind in SKIP:return
        style=styles(el,style)
        if style.get("display")=="none" or style.get("visibility")=="hidden":return
        m=m.transform(matrix(el.get("transform","")))
        if kind=="g":
            for child in el:visit(child,m,style,paths)
            return
        if kind not in SHAPES or "class" in el.attrib: raise ValueError("请导出命名图层和实色填充路径，遇到 "+kind)
        color=style.get("fill","#000")
        if color=="none":return
        if "url(" in color or color=="currentColor":raise ValueError("请先展开渐变或图案填充")
        clean=ET.Element(kind,{k:v for k,v in el.attrib.items() if k!="transform"})
        builder=PathBuilder();builder.add_path_from_element(clean)
        for path in builder.paths:
            pen=RecordingPen();parse_path(path,TransformPen(pen,m))
            commands=[[tags[op],*[round(v,5) for point in points for v in point]] for op,points in pen.value if op!="endPath"]
            if commands:paths.append({"color":color,"fillRule":style.get("fill-rule","nonzero"),"commands":commands})
    base=Identity.translate(-x,-y).transform(matrix(root.get("transform","")))
    base_style=styles(root,{})
    groups=[g for g in root if tag(g) not in SKIP]
    while len(groups)==1 and tag(groups[0])=="g":
        wrap=groups[0];base=base.transform(matrix(wrap.get("transform","")));base_style=styles(wrap,base_style)
        groups=[g for g in wrap if tag(g) not in SKIP]
    layers=[];used=set()
    for group in groups:
        name=group.get(LABEL) or group.get("id")
        if not name or name in used or any(c in name for c in "/\\:"):raise ValueError("每个部件需要独立、唯一的图层名称，如 body、tail")
        used.add(name);paths=[]
        visit(group,base,base_style,paths)
        if paths:layers.append({"slot":name,"width":w,"height":h,"paths":paths})
    if len(layers)<2:raise ValueError("至少分出两个可见部件，例如 body 和 tail")
    return {"width":w,"height":h,"anchor":[w/2,h],"layers":layers}
