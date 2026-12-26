import { useId, type CSSProperties } from "react";
import type { atmosphere } from "@/lib/domain/room-signals";

// Coordinates below use the natural size of room.webp. Window lights, desk lamp
// and outside particles stay registered to the picture at every aspect scale.
const bulbs = [
  [125, 100],
  [213, 93],
  [305, 76],
  [359, 36],
  [525, 40],
  [584, 48],
  [778, 13],
  [874, 25],
  [916, 46],
  [980, 46],
  [1013, 18],
  [1200, 43],
];
const stars = [
  [773, 201],
  [802, 157],
  [849, 167],
  [868, 109],
  [896, 145],
  [922, 93],
  [958, 105],
  [985, 167],
  [936, 198],
  [1010, 120],
  [1045, 147],
  [1076, 151],
  [753, 231],
  [819, 224],
  [858, 202],
  [879, 218],
  [973, 227],
  [851, 135],
  [807, 120],
];
const houses = [
  [801, 393],
  [813, 391],
  [843, 430],
  [870, 390],
  [934, 363],
  [959, 350],
  [972, 331],
  [983, 331],
  [882, 417],
  [908, 428],
  [946, 432],
  [1001, 316],
  [782, 356],
];
const glass = `M726 74H1117L1015 103V448L985 452L972 449L957 464L934 457L930 486
  L850 489L811 414L769 389L728 370Z
  M651 115L708 126V211L651 199Z M645 215L708 227V311L645 306Z
  M646 318L708 327V393L646 421Z M1039 122L1086 108V201L1039 212Z
  M1101 102L1121 97L1131 191L1101 196Z M1039 222L1086 214V306L1039 311Z
  M1101 211L1134 206L1157 301L1101 308Z M1039 325L1086 321V411L1039 412Z
  M1101 317L1157 314L1168 418L1101 413Z M1101 426L1163 431V476L1101 471Z`;
// Leave the foreground vines, shutters and hill crest visible above the sky.
const sky = `M726 74L748 78Q744 91 758 104L762 115Q764 119 775 122L784 160L780 175L773 170
 Q761 173 775 195L768 192L769 212L758 206Q753 223 765 237L774 264L763 261L758 277
 L781 273L816 258L829 250L854 252L869 258L886 264L931 260L962 256L993 264L1017 263L1118 283V71
 H879Q880 85 858 96L852 118L841 114L837 129L818 149L803 148L818 133L831 115L827 101
 Q812 96 809 86L793 79L780 81Q780 94 774 89L767 76Z
 M650 100H708V286H650Z`;
const slivers = [
  [760, 0],
  [884, 4],
  [960, 7],
  [913, 3],
  [1037, 0],
  [798, 7],
  [1119, 4],
  [867, 10],
  [1005, 9],
  [946, 11],
  [661, 2],
  [819, 4],
];

type Scene = ReturnType<typeof atmosphere>;
export function RoomScenery({ light, season }: Scene) {
  const id = useId();
  const fill = (key: string) => "url(#" + id + key + ")";
  const night = light === "night";
  const particle =
    season === "winter" ? (
      <circle r="4" fill="white" />
    ) : season === "summer" ? (
      <>
        <circle fill={fill("glow")} r="23" />
        <circle r="3.5" fill="#fffec3" />
      </>
    ) : season === "spring" ? (
      <path fill="#ffb4c9" stroke="#fff0ee" strokeWidth="1.2" d="M-9 3Q-4-9 5-7L5-3L9-4Q7 6-9 3Z" />
    ) : (
      <path
        fill="#ed7238"
        stroke="#ffc353"
        strokeWidth="1.2"
        d="M-2 10L-1 4L-11 3L-7 0L-12-6L-4-4L0-13L3-4L12-6L8 0L11 3L1 4Z"
      />
    );
  return (
    <svg className="room-scenery" viewBox="0 0 1672 941" aria-hidden="true">
      <defs>
        <clipPath id={id + "glass"}>
          <path d={glass} />
        </clipPath>
        <linearGradient id={id + "sky"} x2="0%" y2="100%">
          <stop stopColor={night ? "#071537" : "#51b7ff"} stopOpacity=".76" />
          <stop
            offset="56%"
            stopColor={night ? "#295299" : "#94dafd"}
            stopOpacity={night ? 0.97 : 0.75}
          />
          <stop
            offset="100%"
            stopColor={night ? "#997bb0" : "#e6ffff"}
            stopOpacity={night ? 0.96 : 0.55}
          />
        </linearGradient>
        <radialGradient id={id + "glow"}>
          <stop stopColor="#fffbd4" />
          <stop offset=".24" stopColor="#ffdb85" stopOpacity=".75" />
          <stop offset="1" stopColor="#ff9140" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={id + "halo"}>
          <stop stopColor="#ebf9ff" stopOpacity=".75" />
          <stop offset="1" stopColor="#afd4ff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id + "lamp"} x2="0%" y2="100%">
          <stop stopColor="#ffe596" stopOpacity=".65" />
          <stop offset="1" stopColor="#ffd795" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g clipPath={fill("glass")}>
        {light !== "evening" && <path d={sky} fill={fill("sky")} />}
        {night && (
          <>
            <circle cx={934} cy={162} r={94} fill={fill("halo")} />
            <path fill="#fffbd9" d="M936 135A30 30 0 1 0 962 178A28 28 0 0 1 936 135Z" />
            <g fill="#f5fbff">
              {stars.map(([x, y], i) => (
                <circle key={x} cx={x} cy={y} r={(i % 3) + 1} opacity=".88" />
              ))}
            </g>
            <g className="room-twinkle">
              {[0, 3, 9, 11, 15].map((i) => (
                <path
                  key={i}
                  transform={"translate(" + stars[i].join(" ") + ")"}
                  fill="#fffadd"
                  d="M-9 0L-2-1L0-10L2-1L9 0L2 1L0 10L-2 1Z"
                />
              ))}
            </g>
            {houses.map(([x, y]) => (
              <g key={x}>
                <circle cx={x} cy={y} r={15} fill={fill("glow")} opacity=".54" />
                <rect x={x - 1.5} y={y - 2} width="4" height="5" fill="#ffda8b" />
              </g>
            ))}
          </>
        )}
        {slivers.map(([x, d], i) => (
          <g key={x} transform={"translate(" + x + " 0)"}>
            <g
              className="room-particle"
              style={
                {
                  "--y": 96 + ((d * 71) % 352) + "px",
                  "--delay": -d + "s",
                  "--length": 7 + (i % 5) + "s",
                } as CSSProperties
              }
            >
              <g transform={"rotate(" + i * 37 + ")"}>{particle}</g>
            </g>
          </g>
        ))}
      </g>
      {night && (
        <>
          {bulbs.map(([x, y]) => (
            <g key={x}>
              <circle cx={x} cy={y} r="62" fill={fill("glow")} opacity=".59" />
              <circle cx={x} cy={y} r="12" fill="#ffd68d" opacity=".96" />
              <circle cx={x} cy={y} r="8" fill="#ffffeb" />
            </g>
          ))}
          <path d="M467 544L635 522L769 753L326 770Z" fill={fill("lamp")} opacity=".34" />
          <ellipse cx={554} cy={548} rx={163} ry={80} fill={fill("glow")} opacity=".48" />
          <ellipse
            cx={552}
            cy={535}
            rx={76}
            ry={8}
            transform="rotate(-8 552 535)"
            fill="#fffad5"
            opacity=".89"
          />
          <ellipse cx="573" cy="696" rx="264" ry="78" fill={fill("glow")} opacity=".18" />
        </>
      )}
    </svg>
  );
}

// The illustrated pet only appears during the short stretch. Its paws, ears,
// haunches and tail animate separately around fixed joints on the windowsill.
export function RoomCat() {
  const id = useId();
  return (
    <svg className="room-cat-stretch" viewBox="0 0 1672 941" aria-hidden="true">
      <defs>
        <linearGradient id={id} x2="20%" y2="100%">
          <stop stopColor="#ffcf75" />
          <stop offset=".43" stopColor="#ed943c" />
          <stop offset="1" stopColor="#c56d2d" />
        </linearGradient>
      </defs>
      <g
        transform="translate(902 380)"
        fill={"url(#" + id + ")"}
        stroke="#79431e"
        strokeWidth="2.3"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <ellipse cx="97" cy="134" rx="87" ry="7" opacity=".38" fill="#62330d" stroke="none" />
        <g className="room-tail">
          <path
            d="M153 96Q196 84 182 35Q179 26 188 25Q202 22 205 49Q210 115 157 119"
            strokeWidth="3"
          />
          <path fill="#ffefc7" stroke="none" d="M185 43Q177 29 188 26Q199 24 203 42Z" />
          <path d="M188 58L203 56M186 74L202 77M182 89L194 96" stroke="#a95623" strokeWidth="6" />
        </g>
        <path d="M109 95Q114 111 105 123Q91 134 111 135L134 133L143 107Z" />
        <g className="room-cat-back">
          <path d="M42 110C80 94 89 52 133 51C171 50 175 85 169 113L153 125C128 106 132 101 110 111Q89 130 60 127Z" />
          <path
            d="M78 101Q94 91 95 71M102 67Q107 76 102 90M125 56Q130 72 124 79M144 56Q139 65 144 72"
            fill="none"
            stroke="#b45a29"
            strokeWidth="6"
          />
          <path d="M138 76Q113 83 129 108L143 120Q120 131 140 135L166 135L165 107" />
          <path
            d="M143 120Q120 131 140 135L163 135L161 125Q147 127 143 120Z"
            fill="#ffe4be"
            stroke="none"
          />
        </g>
        <g className="room-cat-paws">
          <path d="M75 121Q44 128 29 122Q13 119 7 129Q2 136 20 135L54 134Q85 139 102 112" />
          <path
            d="M32 125Q26 134 31 134L12 134Q2 133 11 127Q14 121 32 125Z"
            fill="#fff3d5"
            stroke="none"
          />
          <path d="M90 117Q70 131 45 128Q32 126 28 135L54 136Q73 137 94 125" fill="#ffdea7" />
        </g>
        <g className="room-cat-head">
          <path d="M30 103L24 73L46 84Q58 80 66 83L83 66L86 95Q98 127 57 130Q19 129 30 103Z" />
          <path d="M33 94L30 82L41 88M72 87L81 76L81 90" fill="#ec9471" stroke="none" />
          <path d="M47 87L52 96M56 85L58 94M65 86L64 94" stroke="#b05826" strokeWidth="4" />
          <path
            d="M33 113Q50 117 58 104Q69 116 85 110Q80 127 58 129Q37 129 33 113Z"
            fill="#fff3da"
            stroke="none"
          />
          <path
            d="M38 105Q45 100 49 106M66 104Q72 98 78 102M53 114Q56 117 59 113Q63 117 66 112"
            fill="none"
            stroke="#653224"
            strokeWidth="2.9"
          />
          <path d="M55 108L62 108L59 112Z" fill="#8b4b38" />
          <path
            d="M41 115L18 110M41 118L17 121M76 112L96 107M77 116L97 119"
            stroke="#f9e6c4"
            strokeWidth="1.6"
          />
        </g>
      </g>
    </svg>
  );
}
