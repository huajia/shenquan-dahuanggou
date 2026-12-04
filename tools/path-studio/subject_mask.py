"""Optional user-installed MobileSAM environment; stdin and stdout are PNG."""
import os
import contextlib
import io
import sys
from pathlib import Path
import numpy as np
from PIL import Image
import torch


def main():
    source = Path(os.environ["MOBILESAM_SOURCE"]).resolve()
    checkpoint = Path(os.environ["MOBILESAM_CHECKPOINT"]).resolve()
    if not source.is_dir() or not checkpoint.is_file():
        raise ValueError("Configure MOBILESAM_SOURCE and MOBILESAM_CHECKPOINT")
    sys.path.insert(0, str(source))
    with contextlib.redirect_stdout(sys.stderr):
        from mobile_sam import SamPredictor, sam_model_registry
        torch.set_num_threads(3)
        model = sam_model_registry["vit_t"](checkpoint=str(checkpoint))
        model.eval()
        rgb = np.array(Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGB"))
        box = np.array(list(map(float,sys.argv[1:5])),dtype=np.float32)
        with torch.inference_mode():
            predictor = SamPredictor(model)
            predictor.set_image(rgb)
            masks,scores,_ = predictor.predict(box=box,multimask_output=True)
    x0,y0,x1,y1 = box.astype(int)
    inside = masks[:,y0:y1+1,x0:x1+1].sum(axis=(1,2))
    fraction_inside = inside / np.maximum(1,masks.sum(axis=(1,2)))
    score = scores* fraction_inside
    foreground = masks[int(np.argmax(score))]
    if not foreground.any():
        raise ValueError("未识别到主体")
    Image.fromarray(foreground.astype(np.uint8)*255).save(sys.stdout.buffer,"PNG")


if __name__=="__main__":
    main()
