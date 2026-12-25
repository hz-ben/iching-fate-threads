export function InkWashBackdrop({
  variant = 'light',
}: {
  variant?: 'light' | 'dark';
}) {
  if (variant === 'dark') {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden select-none print:hidden"
      >
        {/* Luminous pale-ink mist drifting across deep ink */}
        <div
          className="ink-drift-a absolute -top-24 -left-24 w-[48rem] h-[24rem] rounded-full blur-3xl"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(214, 222, 232, 0.22) 0%, rgba(168, 178, 192, 0.10) 45%, transparent 74%)',
          }}
        />
        <div
          className="ink-drift-b absolute top-[28%] -right-28 w-[44rem] h-[22rem] rounded-full blur-3xl"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(186, 196, 210, 0.18) 0%, rgba(132, 144, 158, 0.08) 48%, transparent 75%)',
          }}
        />
        <div
          className="ink-drift-c absolute -bottom-24 left-[22%] w-[42rem] h-[20rem] rounded-full blur-3xl"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(226, 232, 240, 0.15) 0%, rgba(154, 164, 178, 0.06) 50%, transparent 74%)',
          }}
        />
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden select-none print:hidden"
    >
      {/* Elongated pale ink-smoke plume drifting left-to-right */}
      <div
        className="ink-drift-a absolute -top-16 -left-16 w-[46rem] h-[20rem] rounded-full blur-3xl"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(64, 72, 82, 0.14) 0%, rgba(92, 102, 114, 0.07) 48%, transparent 74%)',
        }}
      />
      {/* Soft misty ink cloud drifting across right side */}
      <div
        className="ink-drift-b absolute top-[22%] -right-20 w-[44rem] h-[22rem] rounded-full blur-3xl"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(84, 92, 104, 0.13) 0%, rgba(118, 126, 138, 0.06) 50%, transparent 74%)',
        }}
      />
      {/* Gentle lower ink-wash ribbon */}
      <div
        className="ink-drift-c absolute bottom-[-8%] left-[18%] w-[42rem] h-[19rem] rounded-full blur-3xl"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(72, 80, 92, 0.11) 0%, rgba(110, 118, 130, 0.05) 52%, transparent 74%)',
        }}
      />
    </div>
  );
}
