const ink = "#202039";

function Spark({ x, y, scale = 1 }: { x: number; y: number; scale?: number }) {
  return (
    <path
      d="M0-13Q1-2 11 0Q1 2 0 13Q-2 2-11 0Q-2-2 0-13Z"
      transform={`translate(${x} ${y}) scale(${scale})`}
      fill="#ffdb64"
      strokeWidth="2"
    />
  );
}

export function CalendarArt() {
  return (
    <svg
      className="art"
      viewBox="0 0 300 180"
      aria-hidden="true"
      stroke={ink}
      fill="none"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <ellipse cx="151" cy="156" rx="91" ry="8" fill="#ccc7fd" stroke="none" />
      <Spark x={44} y={86} />
      <Spark x={237} y={35} scale={0.8} />
      <path d="m62 39-11-7m20-2-3-14m-12 36-14 2" />
      <g transform="rotate(-8 146 88)">
        <rect x="83" y="40" width="136" height="112" rx="15" fill={ink} />
        <rect x="78" y="34" width="136" height="112" rx="15" fill="#fffefa" />
        <path d="M78 68V49Q78 34 93 34H199Q214 34 214 49V68Z" fill="#7665ff" />
        {[104, 146, 188].map((x) => (
          <g key={x}>
            <circle cx={x} cy="50" r="6" fill={ink} />
            <rect x={x - 4} y="21" width="8" height="30" rx="4" fill="#fff" />
          </g>
        ))}
        {[0, 1, 2, 3].map((col) =>
          [0, 1].map((row) => (
            <rect
              key={row * 4 + col}
              x={94 + col * 28}
              y={82 + row * 27}
              width="18"
              height="17"
              rx="4"
              stroke="none"
              fill={row === 0 && col === 1 ? "#7565ff" : "#dfddfb"}
            />
          )),
        )}
        <path d="m125 90 5 5 10-12" stroke="#fff" strokeWidth="2.6" />
      </g>
      <g transform="rotate(37 213 108)">
        <rect x="201" y="51" width="24" height="92" rx="7" fill="#ff9e93" />
        <path d="M201 70H225V139H201Z" fill="#ffcf64" />
        <path d="M201 67H225V77H201Z" fill="white" />
        <path d="M201 139H225L213 161Z" fill="#fff2d9" />
        <path d="M209 154H216L213 161Z" fill={ink} />
        <path d="M209 80V135" stroke="#fff1ac" strokeWidth="4" />
      </g>
    </svg>
  );
}

export function ClockArt() {
  return (
    <svg
      className="art"
      viewBox="0 0 300 180"
      aria-hidden="true"
      stroke={ink}
      fill="none"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <ellipse cx="150" cy="156" rx="90" ry="8" fill="#afe6d4" stroke="none" />
      <Spark x={70} y={43} />
      <Spark x={240} y={111} scale={0.8} />
      <path d="m215 45 7-15m3 24 17-6m-71-22 2-7m-7-2 14 4" />
      <g transform="rotate(9 150 90)">
        <circle cx="145" cy="96" r="63" fill={ink} />
        <circle cx="149" cy="92" r="63" fill="#5edbbc" />
        <circle cx="149" cy="92" r="51" fill="#fffefa" />
        {[0, 90, 180, 270].map((angle) => (
          <path key={angle} transform={`rotate(${angle} 149 92)`} d="M149 49v6" />
        ))}
        <path strokeWidth="6" d="M124 80 149 92 168 63" />
        <circle cx="149" cy="92" r="6" fill="#ffcf64" />
      </g>
      <g transform="rotate(-10 101 121)">
        <circle cx="99" cy="123" r="28" fill={ink} />
        <circle cx="98" cy="120" r="28" fill="#7464ff" />
        <path d="m86 120 8 9 16-17" strokeWidth="6" stroke="#fff" />
      </g>
    </svg>
  );
}
