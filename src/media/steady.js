/**
 * Congela las zonas de la imagen que no cambian de verdad de un cuadro a otro.
 *
 * Un fondo quieto nunca llega igual dos veces: el ruido de cámara y la compresión del video
 * original cambian un poco cada píxel, y el WebP lo vuelve a guardar todo en cada cuadro.
 * Aquí cada bloque se compara con lo último que se mostró ahí y, si la diferencia es imperceptible,
 * se repite tal cual. Así esos bloques salen gratis y el peso se gasta en lo que se mueve.
 *
 * Se compara con lo mostrado (no con el cuadro anterior) para que un cambio lento no se acumule.
 */
export function createBlockHolder({
  width,
  height,
  block = 16, // igual que los macrobloques de VP8
  meanDiff = 6, // diferencia media (0-255) a partir de la cual el bloque ha cambiado
  peakDiff = 28, // …o bien este salto…
  peakPixels = 8, // …en al menos estos píxeles (detalles pequeños: labios, ojos, texto)
  hardDiff = 64 // un salto así en un solo píxel no es ruido: sin esto quedan puntos sueltos pegados
}) {
  const stride = width * 4;
  let shown = null;

  function changed(frame, x0, y0, x1, y1) {
    const limit = meanDiff * (x1 - x0) * (y1 - y0);
    let sum = 0;
    let peaks = 0;
    for (let y = y0; y < y1; y++) {
      for (let i = y * stride + x0 * 4, end = y * stride + x1 * 4; i < end; i += 4) {
        let d = 0;
        for (let c = 0; c < 4; c++) {
          const dc = Math.abs(frame[i + c] - shown[i + c]);
          if (dc > d) d = dc;
        }
        sum += d;
        if (d > hardDiff || (d > peakDiff && ++peaks >= peakPixels)) return true;
      }
      if (sum > limit) return true;
    }
    return false;
  }

  /** Modifica `frame` (4 bytes por píxel) en el sitio. */
  return (frame) => {
    if (!shown) {
      shown = Buffer.from(frame);
      return;
    }
    for (let y0 = 0; y0 < height; y0 += block) {
      const y1 = Math.min(height, y0 + block);
      for (let x0 = 0; x0 < width; x0 += block) {
        const x1 = Math.min(width, x0 + block);
        const isNew = changed(frame, x0, y0, x1, y1);
        const from = isNew ? frame : shown;
        const to = isNew ? shown : frame;
        for (let y = y0; y < y1; y++) {
          const a = y * stride + x0 * 4;
          from.copy(to, a, a, y * stride + x1 * 4);
        }
      }
    }
  };
}
