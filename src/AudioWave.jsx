const barHeights = [8, 15, 24, 16, 32, 21, 26, 14, 7];

export default function AudioWave() {
  return (
    <span className="audio-wave" aria-hidden="true">
      {barHeights.map((height, index) => (
        <span key={index} style={{
          '--bar-height': height + 'px',
          '--bar-delay': -(index * 137) + 'ms',
          '--bar-speed': 540 + (index % 4) * 115 + 'ms',
        }} />
      ))}
    </span>
  );
}
