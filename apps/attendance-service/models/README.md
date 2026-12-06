# UltraFace model

`ultraface-rfb-320.onnx` is the CPU UltraFace RFB-320 model (FP32, ONNX opset 9). See the [pinned Model Zoo file](https://github.com/onnx/models/tree/c5cae0f1942c8d7727372c7b1f6b485aa39e4421/validated/vision/body_analysis/ultraface), [Fei Yu's implementation](https://github.com/Linzaer/Ultra-Light-Fast-Generic-Face-Detector-1MB), and the [MIT license](LICENSE).

SHA-256 is `34cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017`.

The worker checks the digest and loads the model once. It accepts an image when at least one face score meets the threshold (0.9 by default). Lighting, pose, and occlusion can affect the result. The worker returns no face coordinates or biometric templates.
