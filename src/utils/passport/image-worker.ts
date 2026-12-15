import path from 'node:path';
import sharp from 'sharp';

// This file runs in a single-use child. No Telegram, database or bot imports.
sharp.cache(false);
sharp.concurrency(1);

async function recognize(image: Buffer): Promise<string> {
  const { default: Ocr } = await import('@gutenye/ocr-node');
  const ocr = await Ocr.create({
    onnxOptions: {
      enableCpuMemArena: false,
      enableMemPattern: false,
      intraOpNumThreads: 1,
      interOpNumThreads: 1,
    },
  });
  const lines: Array<{ text: string }> = await ocr.detect(image);
  return lines.map((line) => line.text).join('\n');
}

async function detectFace(image: Buffer): Promise<boolean> {
  const { default: faceapi } = await import('@vladmandic/face-api/dist/face-api.node-wasm.js');
  const { default: tf } = await import('@tensorflow/tfjs');
  await import('@tensorflow/tfjs-backend-wasm');
  await tf.setBackend('wasm');
  await tf.ready();
  await faceapi.nets.tinyFaceDetector.loadFromDisk(
    path.join(process.cwd(), 'node_modules', '@vladmandic/face-api', 'model'),
  );
  const { data, info } = await sharp(image)
    .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const tensor = tf.tensor3d(data, [info.height, info.width, 3]);
  try {
    const faces = await faceapi.detectAllFaces(tensor, new faceapi.TinyFaceDetectorOptions());
    return faces.length > 0;
  } finally {
    tensor.dispose();
  }
}

process.once('message', async (image: Buffer) => {
  try {
    const value = await (process.argv[2] === 'ocr' ? recognize(image) : detectFace(image));
    process.send!({ value, maxRSS: process.resourceUsage().maxRSS }, () => process.exit(0));
  } catch (error) {
    process.send!({ error: error instanceof Error ? error.message : String(error) }, () =>
      process.exit(1),
    );
  }
});
