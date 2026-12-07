# EAST text detector (optional)

The browser OCR pipeline looks for a TensorFlow.js graph model at:

```
/models/east/model.json
```

When the weights are present, `src/lib/ocrPipeline.ts` runs the EAST detector
with TensorFlow.js to propose text-line regions, crops the enhanced receipt, and
sends each crop to Tesseract.js. When the model is missing (the normal case for
a fresh clone), the pipeline automatically falls back to a projection-profile
text line detector so the scanner still works fully offline.

## Adding the weights

Use any EAST model converted to the TensorFlow.js `graph-model` format. Then run:

```powershell
$env:EAST_MODEL_URL="https://example.com/east/model.json"
node scripts/fetch-east-model.mjs
```

The script downloads `model.json`, every weight shard referenced by its
`weightsManifest`, and writes them to this directory. Restart the dev server so
Vite serves the new files, then scan a receipt. The UI badge changes from
`projection+tesseract` to `east+tesseract`.

The model is not committed because pretrained EAST weights are large and their
licences vary. The fallback keeps the application deployable without it.
