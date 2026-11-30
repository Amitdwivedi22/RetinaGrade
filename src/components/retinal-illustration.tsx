export function RetinalIllustration() {
  return (
    <figure className="landing-enter landing-delay-1 relative mx-auto w-full max-w-lg">
      <div className="overflow-hidden rounded-2xl border border-accent/15 bg-accent-soft p-3 sm:p-5">
        <div className="flex items-center justify-between px-2 pt-2 font-mono text-[10px] tracking-widest text-accent">
          <span>RETINAL PERSPECTIVES</span><span aria-hidden="true">RG / 01</span>
        </div>
        <svg viewBox="0 0 480 440" fill="none" xmlns="http://www.w3.org/2000/svg"
          className="aspect-[12/11] w-full text-accent" aria-hidden="true" focusable="false">
          <defs>
            <clipPath id="retinal-disc"><circle cx="240" cy="220" r="132" /></clipPath>
          </defs>
          <g stroke="currentColor" strokeWidth="1">
            <circle cx="240" cy="220" r="192" opacity=".1" />
            <circle cx="240" cy="220" r="173" opacity=".16" strokeDasharray="2 8" />
            <circle cx="240" cy="220" r="150" opacity=".22" />
          </g>
          <circle cx="240" cy="220" r="132" fill="var(--accent)" />
          <circle cx="240" cy="220" r="117" stroke="var(--accent-soft)" strokeOpacity=".14" />
          <circle cx="240" cy="220" r="96" stroke="var(--accent-soft)" strokeOpacity=".08" />
          <g clipPath="url(#retinal-disc)" stroke="var(--accent-soft)" strokeLinecap="round" strokeLinejoin="round">
            <g strokeWidth="3" opacity=".65">
              <path d="M290 226c-24-2-36-18-54-38s-31-36-59-42-42-18-55-40" />
              <path d="M290 226c-25 5-37 24-55 42s-29 42-59 49-47 19-60 41" />
              <path d="M290 226c-7-25-2-50 6-76s11-53 4-77" />
              <path d="M290 226c-2 28 8 43 25 62s20 39 19 63" />
            </g>
            <g strokeWidth="1.5" opacity=".45">
              <path d="M244 197c-26 2-52-2-76-13s-41-13-67-9 M212 162c-2-20-9-32-24-50 M172 145c-4-19-2-29 2-44 M271 212c-22 8-43 7-65 2s-44-2-66 4 M251 251c-29-3-49 2-66 14s-35 17-59 15 M217 287c3 21-5 43-18 60 M176 317c-4-14-12-24-24-29 M288 176c-20-9-33-24-38-43s-10-30-20-43 M302 122c15-3 28-14 35-29 M303 273c-10 10-13 31-10 46 M322 297c21-1 33 4 47 19 M290 226c18-18 40-25 62-22s36-3 49-13" />
            </g>
          </g>
          <ellipse cx="290" cy="226" rx="12" ry="16" fill="var(--accent-soft)" fillOpacity=".8" />
          <ellipse cx="290" cy="226" rx="6" ry="9" fill="var(--accent)" fillOpacity=".3" />
          <circle cx="226" cy="229" r="15" fill="var(--accent-hover)" fillOpacity=".5" />
          <g stroke="currentColor" strokeWidth="1" opacity=".5">
            <path d="M34 220h24 M422 220h24 M240 14v24 M240 402v24" />
            <path d="M81 64h-13v13 M399 64h13v13 M81 376h-13v-13 M399 376h13v-13" />
          </g>
          <g fill="currentColor"><circle cx="240" cy="28" r="3" /><circle cx="432" cy="220" r="3" /></g>
        </svg>
        <div className="flex items-center gap-2 border-t border-accent/15 px-2 py-3 text-[11px] text-accent">
          <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />Concept illustration · not a screening result
        </div>
      </div>
      <figcaption className="mt-3 text-center text-xs leading-5 text-muted">A closer look. A more considered perspective.</figcaption>
    </figure>
  );
}
