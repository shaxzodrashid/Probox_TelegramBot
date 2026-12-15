import sharp from 'sharp';

// Each Telegram upload is unique. Avoid retaining decoded images in libvips
// between requests or multiplying its thread count by the host CPU count.
sharp.cache(false);
sharp.concurrency(Math.min(sharp.concurrency(), 2));

export const PASSPORT_ROTATION_ANGLES = [0, 90, 180, 270] as const;

export interface PassportImageVariant {
  angle: number;
  buffer: Buffer;
  width: number;
  height: number;
}

export interface PassportImageVariantSet {
  metadata: {
    format?: string;
    width?: number;
    height?: number;
    orientation?: number;
  };
  variants: PassportImageVariant[];
}

export async function buildPassportImageVariants(
  imageBuffer: Buffer,
): Promise<PassportImageVariantSet> {
  const metadata = await sharp(imageBuffer, { failOn: 'none' }).metadata();
  // OCR expands every pixel into multiple JS arrays and native tensors. Only
  // resize the scan copy, retaining the original for the confirmed upload.
  const { width, height } = metadata;
  const scale = Math.sqrt((1280 * 832) / (width * height));
  const edge = Math.min(1280, Math.floor(Math.max(width, height) * scale));
  const normalizedBuffer = await sharp(imageBuffer, { failOn: 'none' })
    .rotate()
    .resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
    .toBuffer();
  const variants: PassportImageVariant[] = [];

  for (const angle of PASSPORT_ROTATION_ANGLES) {
    const transformed =
      angle === 0
        ? sharp(normalizedBuffer, { failOn: 'none' })
        : sharp(normalizedBuffer, { failOn: 'none' }).rotate(angle);
    const { data, info } = await transformed.toBuffer({ resolveWithObject: true });

    variants.push({
      angle,
      buffer: data,
      width: info.width,
      height: info.height,
    });
  }

  return {
    metadata: {
      format: metadata.format,
      width: metadata.width,
      height: metadata.height,
      orientation: metadata.orientation,
    },
    variants,
  };
}
