"""
Receipt OCR for 7day Pantry (DESIGN.md, Receipts).

One lasting process holds the OCR models (PaddleOCR's, run by RapidOCR on ONNX Runtime, on the CPU), so a photo is read in
seconds with no model to load. POST /ocr with a JPEG body; the answer is the text lines found, each with its box (pixels,
x0 y0 x1 y1) and confidence. GET /health answers ok. It keeps nothing: the photo is read in memory and dropped.
"""
import json
import os
import signal
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import cv2
import numpy as np
import onnxruntime
from rapidocr import RapidOCR

onnxruntime.disable_telemetry_events()   # on by default since 1.32; the container has no way out either (shopping-ocr.network)

MAX_BYTES = 8 * 1024 * 1024
MAX_SIDE = 2400          # longer photos are scaled down: receipt print stays readable, the work stays bounded
PORT = int(os.environ.get("OCR_PORT", "8897"))

engine = RapidOCR()
lock = threading.Lock()  # one photo at a time: the models use every core


def look(img):
    """The text in a picture as it stands. No turning of single words: a short one can look right upside down."""
    out = engine(img, use_cls=False)
    if out.boxes is None:
        return [], 0.0, False
    found = list(zip(out.boxes, out.txts, out.scores))
    long = [(b, c) for b, t, c in found if len(t) >= 4]
    sure = float(np.mean([c for _, c in long])) if long else 0.0
    # Words standing on end: more of them taller than wide than not.
    tall = sum(np.ptp([p[1] for p in b]) > np.ptp([p[0] for p in b]) for b, _ in long)
    return found, sure, len(long) > 0 and tall * 2 > len(long)


def upright(img):
    """Reads the picture, turned if it lies on its side or upside down. Most are read once; only an odd one is tried again."""
    found, sure, on_end = look(img)
    if not on_end and sure >= 0.8:
        return img, found
    best = (sure if not on_end else 0.0, img, found)
    for turn in ((cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_90_COUNTERCLOCKWISE) if on_end else (cv2.ROTATE_180,)):
        turned = cv2.rotate(img, turn)
        found, sure, on_end_too = look(turned)
        if sure > best[0] and not on_end_too:
            best = (sure, turned, found)
        if sure >= 0.9 and not on_end_too:
            break
    return best[1], best[2]


def read(jpeg: bytes) -> dict:
    img = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("not an image")
    h, w = img.shape[:2]
    scale = min(1.0, MAX_SIDE / max(h, w))
    if scale < 1.0:
        img = cv2.resize(img, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_AREA)
        h, w = img.shape[:2]
    t0 = time.time()
    with lock:
        img, found = upright(img)
    h, w = img.shape[:2]
    lines = []
    for box, text, conf in found:
        xs = [float(p[0]) for p in box]
        ys = [float(p[1]) for p in box]
        line = {"text": str(text), "box": [round(min(xs)), round(min(ys)), round(max(xs)), round(max(ys))],
                "conf": round(float(conf), 3)}
        # Which way its line runs, and how high it is (slantOf in shared/ocr-steps.ts)
        dx, high = xs[1] - xs[0], ((xs[3] - xs[0]) ** 2 + (ys[3] - ys[0]) ** 2) ** 0.5
        if dx >= high * 1.2:
            line |= {"tilt": round((ys[1] - ys[0]) / dx, 4), "high": round(high, 1)}
        lines.append(line)
    return {"width": w, "height": h, "ms": round((time.time() - t0) * 1000), "lines": lines}


class Handler(BaseHTTPRequestHandler):
    def _json(self, code: int, body: dict):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            return self._json(200, {"ok": True})
        self._json(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/ocr":
            return self._json(404, {"error": "not found"})
        try:
            n = int(self.headers.get("content-length", "0"))
        except ValueError:
            n = 0
        if n <= 0 or n > MAX_BYTES:
            return self._json(413, {"error": "a photo is up to 8 MB"})
        body = self.rfile.read(n)
        try:
            self._json(200, read(body))
        except ValueError as e:
            self._json(400, {"error": str(e)})
        except Exception as e:  # a bad photo must not stop the service
            self._json(500, {"error": type(e).__name__})

    def log_message(self, *args):  # no request log: nothing about a photo is kept
        pass


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))   # the container's stop
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
