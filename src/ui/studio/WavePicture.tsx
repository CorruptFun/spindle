import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DetailPeaks } from '@/analysis/peaks';
import { drawWave } from './tracks/clip-draw';
import styles from './WavePicture.module.css';

/** A stretch of a recording in the pad's colour, filling its box. The picture is filled by the loudest moment: the pad plays a quiet recording as loud as any other. */
export function WavePicture({
  peaks,
  fromSec,
  toSec,
}: {
  peaks: DetailPeaks;
  fromSec: number;
  toSec: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const shown = useMemo(() => {
    const loudest = peaks.peaks.reduce((max, level) => Math.max(max, level), 0);
    return loudest > 0 ? { ...peaks, peaks: peaks.peaks.map((level) => level / loudest) } : peaks;
  }, [peaks]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => {
      setSize({ width: canvas.clientWidth, height: canvas.clientHeight });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const { width, height } = size;
    if (!canvas || !ctx || width === 0) return;
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.ceil(width * ratio);
    canvas.height = Math.ceil(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const color = getComputedStyle(canvas).color;
    const lengthSec = toSec - fromSec;
    drawWave(
      ctx,
      { from: 0, width, height, ratio, color },
      shown,
      { offsetSec: fromSec, lengthSec, fadeInSec: 0, fadeOutSec: 0 },
      width / lengthSec,
    );
  }, [size, shown, fromSec, toSec]);

  return <canvas ref={canvasRef} className={styles.picture} aria-hidden="true" />;
}
