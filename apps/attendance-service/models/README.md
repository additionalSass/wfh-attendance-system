# Pinned face-presence model

`ultraface-rfb-320.onnx`: UltraFace version-RFB-320, ONNX opset 9, FP32, CPU. Source: ONNX Model Zoo commit `c5cae0f1942c8d7727372c7b1f6b485aa39e4421`:
https://github.com/onnx/models/tree/c5cae0f1942c8d7727372c7b1f6b485aa39e4421/validated/vision/body_analysis/ultraface

SHA-256: `34cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017`.

Original implementation: Fei Yu / Linzaer, https://github.com/Linzaer/Ultra-Light-Fast-Generic-Face-Detector-1MB . MIT license reproduced in `LICENSE`. Model Zoo identifies the model license as MIT. Training uses WIDER FACE with cleaned labels; no training or enrollment occurs here. Runtime is Microsoft's MIT-licensed `onnxruntime-node@1.31.1`, pinned in npm and the lockfile. The old model's graph-initializer warnings are suppressed at error log severity; its bytes remain unmodified and integrity checked. The maintained runtime, rather than a new upstream model release, supplies the execution support.

RGB input is resized to 320×240; channel-first floats are `(channel-127)/128`. Scores are `[1,4420,2]`; accept at least one finite face probability ≥0.9 (configurable 0.5–1). Presence alone needs neither bounding-box persistence nor nonmaximum suppression. Multiple detections are accepted. No coordinates, embeddings or templates leave the worker. A pinned model is checked and initialized once per reusable worker, never downloaded on requests.

This is a face-presence heuristic: lighting, occlusion, pose and small faces cause false rejection; false positives are possible. It is not recognition, liveness, capture provenance, location, identity, continuous-work or deepfake verification. Printed, older and generated faces may pass. Production acceptance thresholds need representative consented validation.
