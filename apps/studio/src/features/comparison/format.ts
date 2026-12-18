export function percent(value: number) {
  return (value * 100).toFixed(2) + "%";
}

export function points(delta: number) {
  return (delta > 0 ? "+" : "") + (delta * 100).toFixed(2);
}

export function sum(values: number[]) {
  return values.reduce((total, n) => total + n, 0);
}
