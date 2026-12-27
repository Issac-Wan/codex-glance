// Only the most recent sample per turn is used. History lives on the active strip.
export function recordSpeed(samples, speed) {
  if (speed.tps !== null && speed.turn != null) {
    const previous = samples.find((sample) => sample.turn === speed.turn);
    if (previous) previous.value = speed.tps;
    else samples.push({ turn: speed.turn, value: speed.tps });
    if (samples.length > 12) samples.shift();
  }
  const rates = samples.map((sample) => sample.value);
  if (rates.length < 2) return null;
  const high = Math.max(...rates),
    low = Math.min(...rates);
  const line = (x, y, width, height) => {
    const points = rates.map((rate, i) => [
      x + (width * i) / (rates.length - 1),
      y + height * (high === low ? 0.5 : (high - rate) / (high - low)),
    ]);
    let d = 'M' + points[0][0] + ' ' + points[0][1];
    for (let i = 1; i < points.length; i++) {
      const [sx, sy] = points[i - 1],
        [ex, ey] = points[i];
      if (width < 50) d += ' L' + ex.toFixed(2) + ' ' + ey.toFixed(2);
      else {
        const mid = ((sx + ex) / 2).toFixed(2);
        d +=
          ' C' +
          mid +
          ' ' +
          sy.toFixed(2) +
          ' ' +
          mid +
          ' ' +
          ey.toFixed(2) +
          ' ' +
          ex.toFixed(2) +
          ' ' +
          ey.toFixed(2);
      }
    }
    return { d, end: points.at(-1)[1] };
  };
  return { large: line(1, 5, 247, 33), small: line(1, 3, 29, 11), count: rates.length };
}
