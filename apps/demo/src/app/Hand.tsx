const bones = [
  [0, 5, 9, 13, 17, 0],
  [0, 1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
];

export function Hand({ xyz }: { xyz: Float32Array | null }) {
  if (!xyz) return <div className="review-hand">No hand in view</div>;
  // Mirror the drawing like the camera preview. The coordinates below remain in tracker space.
  const points = Array.from({ length: 21 }, (_, i) => ({
    x: (1 - xyz[3 * i]!) * 640,
    y: xyz[3 * i + 1]! * 480,
  }));
  return (
    <svg
      className="review-hand"
      role="img"
      aria-label="Mirrored hand with 21 tracked points"
      viewBox="0 0 640 480"
    >
      {bones.map((chain, i) => (
        <polyline
          key={i}
          fill="none"
          stroke="#9c96fe"
          strokeWidth="5"
          points={chain.map((n) => points[n]!.x + "," + points[n]!.y).join(" ")}
        />
      ))}
      {points.map(({ x, y }, i) => (
        <circle
          key={i}
          cx={x}
          cy={y}
          fill={i % 4 === 0 ? "#6aefc9" : "white"}
          r={i % 4 === 0 ? 7 : 5}
        />
      ))}
    </svg>
  );
}
