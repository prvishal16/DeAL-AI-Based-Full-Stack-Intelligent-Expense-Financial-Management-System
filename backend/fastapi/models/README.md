# Optional OCR model

`POST /ml/ocr/inference` loads a generic ONNX graph from this directory. The default
path is `models/receipt_ocr.onnx`; override it with `OCR_MODEL_PATH`.

The endpoint returns raw model output tensors. Structured receipt parsing still happens
in the browser (`src/lib/ocrPipeline.ts` + `src/lib/receiptParser.ts`), so the app works
without any model. A model that returns text or a layout graph needs a matching
post-processor before the API can return `OcrResult`.

Recommended shape:

- Input: `[1, 3, H, W]` float32 RGB normalized to `0..1` (NHWC `[1, H, W, 3]` and
  grayscale `[1, 1, H, W]` are also accepted).
- Outputs: raw tensors; the endpoint reports names, shapes, dtypes and a short preview.

`GET /ml/ocr/status` reports whether `onnxruntime`, Pillow and the model file are
available. The route returns HTTP 503 with a clear message when they are not.
