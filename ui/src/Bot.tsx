import { useEffect, useRef, useState, type RefObject } from 'react';

/**
 * Mascote do whatsapp-mcp: um balão de conversa com uma tela no lugar do rosto.
 * O humor muda conforme o estado da conexão. Ele inclina em direção ao cursor, os olhos acompanham
 * (camadas com paralaxe dão o aspecto 2.5D) e reage quando é clicado.
 */
export type Mood = 'idle' | 'peek' | 'happy' | 'busy' | 'thinking' | 'sleep' | 'worried';

/** Bracinhos laterais. Desligados: o balão sozinho ficou mais limpo. */
const ARMS = false;

const BODY =
  'M66 46 H134 A28 28 0 0 1 162 74 V122 A28 28 0 0 1 134 150 H90 L58 174 L64 150 A28 28 0 0 1 38 122 V74 A28 28 0 0 1 66 46 Z';

export function Bot({ mood = 'idle', size = 160, wave = false, className = '' }: { mood?: Mood; size?: number; wave?: boolean; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [poked, setPoked] = useState(false);
  useLookAt(ref, mood !== 'sleep');

  const poke = () => {
    if (poked) return;
    setPoked(true);
    setTimeout(() => setPoked(false), 700);
  };

  return (
    <span ref={ref} className={`bot-wrap ${className}`} style={{ width: size }}>
    <svg
      className={`bot mood-${mood} ${poked ? 'poked' : ''}`}
      viewBox="0 0 200 200"
      role="img"
      aria-label={LABELS[mood]}
      onPointerDown={poke}
    >
      <ellipse className="bot-shadow" cx="100" cy="188" rx="40" ry="5" />
      <g className="bot-float">
        {/* espessura: uma cópia escura do corpo atrás, deslocada ao contrário da inclinação */}
        <path className="bot-depth" d={BODY} strokeWidth="5" strokeLinejoin="round" />

        {/* braços (desligados por padrão) */}
        {ARMS && (
          <>
            <path className="ink" d="M38 108 C24 108 16 116 16 126" strokeWidth="5" strokeLinecap="round" fill="none" />
            <circle className="bot-hand" cx="16" cy="129" r="6.5" strokeWidth="4.5" />
            <g className={wave ? 'bot-arm wave' : 'bot-arm'}>
              <path d="M162 108 C176 108 184 116 184 126" className="ink" strokeWidth="5" strokeLinecap="round" fill="none" />
              <circle className="bot-hand" cx="184" cy="129" r="6.5" strokeWidth="4.5" />
            </g>
          </>
        )}

        {/* corpo: balão com rabinho */}
        <path className="bot-body" d={BODY} strokeWidth="5" strokeLinejoin="round" />

        {/* tela e rosto andam mais que o corpo: é isso que dá a sensação de profundidade */}
        <g className="bot-screen-layer">
          <rect className="bot-screen" x="54" y="62" width="92" height="68" rx="16" />
          <clipPath id="bot-screen-clip">
            <rect x="54" y="62" width="92" height="68" rx="16" />
          </clipPath>
          <g clipPath="url(#bot-screen-clip)">
            <g className="bot-face-layer">
              <Face mood={poked && mood !== 'sleep' ? 'happy' : mood} />
            </g>
          </g>
          <path className="bot-glare" d="M66 70 Q60 70 60 78 V84" />
        </g>
      </g>

      {mood === 'sleep' && (
        <g className="bot-zzz">
          <text x="160" y="52">z</text>
          <text x="176" y="36">z</text>
        </g>
      )}
      {mood === 'thinking' && (
        <g className="bot-dots">
          <circle cx="146" cy="34" r="4" />
          <circle cx="160" cy="24" r="5" />
          <circle cx="177" cy="14" r="6" />
        </g>
      )}
    </svg>
    </span>
  );
}

/**
 * Writes --lx / --ly (-1..1) on the element: where the cursor is relative to it, eased so the
 * motion stays smooth. The CSS uses them to tilt the bot and shift its layers.
 */
function useLookAt(ref: RefObject<HTMLElement | null>, enabled: boolean): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let target = { x: 0, y: 0 };
    const cur = { x: 0, y: 0 };
    let raf = 0;

    const tick = () => {
      cur.x += (target.x - cur.x) * 0.14;
      cur.y += (target.y - cur.y) * 0.14;
      el.style.setProperty('--lx', cur.x.toFixed(3));
      el.style.setProperty('--ly', cur.y.toFixed(3));
      raf = Math.abs(target.x - cur.x) + Math.abs(target.y - cur.y) > 0.002 ? requestAnimationFrame(tick) : 0;
    };
    const aim = (x: number, y: number) => {
      target = { x, y };
      if (!raf) raf = requestAnimationFrame(tick);
    };
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const reach = Math.max(280, r.width * 2.2);
      const clamp = (v: number) => Math.max(-1, Math.min(1, v));
      aim(clamp((e.clientX - (r.left + r.width / 2)) / reach), clamp((e.clientY - (r.top + r.height / 2)) / reach));
    };
    const onLeave = () => aim(0, 0);

    if (!enabled || reduced) {
      onLeave();
      return () => cancelAnimationFrame(raf);
    }
    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    window.addEventListener('blur', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('blur', onLeave);
      cancelAnimationFrame(raf);
    };
  }, [ref, enabled]);
}

function Face({ mood }: { mood: Mood }) {
  switch (mood) {
    case 'happy':
      return (
        <g className="face">
          <path d="M72 100 Q80 86 88 100" />
          <path d="M112 100 Q120 86 128 100" />
          <path d="M88 110 Q100 124 112 110 Z" className="fill" />
          <ellipse className="cheek" cx="70" cy="114" rx="6" ry="3.5" />
          <ellipse className="cheek" cx="130" cy="114" rx="6" ry="3.5" />
        </g>
      );
    case 'sleep':
      return (
        <g className="face">
          <path d="M72 96 Q80 101 88 96" />
          <path d="M112 96 Q120 101 128 96" />
          <circle cx="100" cy="114" r="3.5" className="fill" />
        </g>
      );
    case 'worried':
      return (
        <g className="face">
          <rect x="74" y="86" width="12" height="16" rx="6" className="fill blink" />
          <rect x="114" y="86" width="12" height="16" rx="6" className="fill blink" />
          <path d="M70 80 L86 84" />
          <path d="M130 80 L114 84" />
          <path d="M88 118 Q94 112 100 118 Q106 124 112 118" />
        </g>
      );
    case 'thinking':
      return (
        <g className="face">
          <rect x="76" y="80" width="12" height="18" rx="6" className="fill blink" />
          <rect x="114" y="80" width="12" height="18" rx="6" className="fill blink" />
          <path d="M92 114 H110" />
        </g>
      );
    case 'busy':
      return (
        <g className="face busy">
          <rect x="72" y="84" width="14" height="20" rx="7" className="fill eye-l" />
          <rect x="114" y="84" width="14" height="20" rx="7" className="fill eye-r" />
          <path d="M90 113 Q100 120 110 113" />
        </g>
      );
    case 'peek':
      // olhando para baixo, para o QR code
      return (
        <g className="face">
          <rect x="74" y="92" width="14" height="18" rx="7" className="fill blink" />
          <rect x="112" y="92" width="14" height="18" rx="7" className="fill blink" />
          <path d="M93 119 Q100 123 107 119" />
        </g>
      );
    default:
      return (
        <g className="face">
          <rect x="74" y="84" width="14" height="20" rx="7" className="fill blink" />
          <rect x="112" y="84" width="14" height="20" rx="7" className="fill blink" />
          <path d="M90 113 Q100 120 110 113" />
        </g>
      );
  }
}

const LABELS: Record<Mood, string> = {
  idle: 'Mascote do whatsapp-mcp',
  peek: 'Mascote olhando para o QR code',
  happy: 'Mascote feliz: conectado',
  busy: 'Mascote trabalhando',
  thinking: 'Mascote pensando',
  sleep: 'Mascote dormindo',
  worried: 'Mascote preocupado',
};
