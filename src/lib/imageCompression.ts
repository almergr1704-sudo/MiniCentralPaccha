export interface CompressedImageResult {
  blob: Blob;
  previewUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}

const MAX_STORAGE_BYTES = 1024 * 1024; // 1 MB hard Storage limit

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('No se pudo leer la imagen seleccionada.'));
    };
    img.src = objectUrl;
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Error al comprimir la fotografía.'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

/**
 * Compresses an uploaded photo on the client to JPEG (max 1280px longest edge, ~200 KB target).
 */
export async function compressEvidenceImage(
  file: File,
  maxDimension = 1280,
  targetMaxBytes = 200 * 1024
): Promise<CompressedImageResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('El archivo seleccionado debe ser una imagen válida (JPG, PNG o WebP).');
  }

  const img = await loadImageElement(file);
  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;

  if (width > maxDimension || height > maxDimension) {
    if (width >= height) {
      height = Math.round((height * maxDimension) / width);
      width = maxDimension;
    } else {
      width = Math.round((width * maxDimension) / height);
      height = maxDimension;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('El navegador no soporta procesamiento de imágenes.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const qualities = [0.84, 0.72, 0.6, 0.48, 0.36, 0.28];
  let bestBlob: Blob | null = null;

  for (const q of qualities) {
    const candidate = await canvasToJpegBlob(canvas, q);
    bestBlob = candidate;
    if (candidate.size <= targetMaxBytes) {
      break;
    }
  }

  if (!bestBlob) {
    throw new Error('No se pudo comprimir la evidencia fotográfica.');
  }

  if (bestBlob.size >= MAX_STORAGE_BYTES) {
    throw new Error('La imagen comprimida supera el límite máximo de 1 MB permitido.');
  }

  const previewUrl = URL.createObjectURL(bestBlob);
  return {
    blob: bestBlob,
    previewUrl,
    width: canvas.width,
    height: canvas.height,
    sizeBytes: bestBlob.size,
  };
}
