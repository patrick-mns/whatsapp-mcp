/**
 * Ilustrações em traço de caneta: tinta preta e uma cor de destaque.
 * O filtro #sketch faz a linha tremer um pouco, como desenho à mão.
 */
export function SketchDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
      <defs>
        <filter id="sketch" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="2" seed="7" />
          <feDisplacementMap in="SourceGraphic" scale="2.6" />
        </filter>
        <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" className="sk-hatch" />
        </pattern>
      </defs>
    </svg>
  );
}

/** Notebook com as conversas guardadas dentro, cadeado, e a nuvem riscada ao lado. */
export function LocalSketch() {
  return (
    <svg className="sketch" viewBox="0 0 320 190" role="img" aria-label="Conversas guardadas neste computador, fora da nuvem">
      <g filter="url(#sketch)">
        {/* nuvem riscada */}
        <path className="sk-ink thin" d="M238 44 q-2 -16 14 -18 q6 -14 22 -8 q14 -4 18 10 q14 2 12 16 z" />
        <path className="sk-ink" d="M232 12 L304 66" />

        {/* tela */}
        <rect className="sk-ink" x="58" y="40" width="168" height="108" rx="6" />
        <rect className="sk-ink thin" x="68" y="50" width="148" height="88" rx="3" />
        {/* conversas */}
        <rect className="sk-accent" x="78" y="60" width="58" height="14" rx="7" />
        <rect className="sk-accent" x="150" y="82" width="56" height="14" rx="7" />
        <rect className="sk-accent" x="78" y="104" width="40" height="14" rx="7" />
        <path className="sk-ink thin" d="M84 74 l-4 7 l10 -6" />
        <path className="sk-ink thin" d="M198 96 l6 7 l-10 -6" />
        {/* cadeado */}
        <path className="sk-ink" d="M168 112 v-8 a10 10 0 0 1 20 0 v8" />
        <rect className="sk-accent" x="162" y="112" width="32" height="24" rx="3" />
        <circle className="sk-paper" cx="178" cy="123" r="3" />

        {/* base */}
        <path className="sk-ink" d="M40 152 H244 L262 172 H22 Z" />
        <path className="sk-fill-hatch" d="M40 152 H244 L262 172 H22 Z" />
        <path className="sk-ink thin" d="M120 162 H164" />
      </g>
    </svg>
  );
}

/** Tomada e plugue: ainda não tem agente ligado. */
export function PlugSketch() {
  return (
    <svg className="sketch" viewBox="0 0 320 150" role="img" aria-label="Nenhum agente plugado ainda">
      <g filter="url(#sketch)">
        {/* cabo */}
        <path className="sk-ink" d="M20 120 C70 120 60 60 110 70 C150 78 140 110 170 100" />
        {/* plugue */}
        <rect className="sk-accent" x="170" y="86" width="40" height="30" rx="5" />
        <path className="sk-ink" d="M210 94 H228 M210 108 H228" />
        {/* tomada */}
        <rect className="sk-ink" x="250" y="66" width="52" height="72" rx="8" />
        <path className="sk-fill-hatch" d="M250 74 a8 8 0 0 1 8 -8 h36 a8 8 0 0 1 8 8 v56 a8 8 0 0 1 -8 8 h-36 a8 8 0 0 1 -8 -8 z" />
        <rect className="sk-paper sk-ink thin" x="266" y="88" width="6" height="14" rx="2" />
        <rect className="sk-paper sk-ink thin" x="280" y="88" width="6" height="14" rx="2" />
        {/* faíscas de "quase" */}
        <path className="sk-accent-line" d="M236 84 l6 -8 M240 101 h10 M236 118 l6 8" />
      </g>
    </svg>
  );
}
