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
        <div
          className="ink-wash-blob ink-drift-a absolute -top-28 -left-24 w-[36rem] h-[36rem] rounded-full blur-3xl"
          style={{
            background:
              'radial-gradient(circle, rgba(226, 210, 192, 0.09) 0%, rgba(226, 210, 192, 0.03) 45%, transparent 72%)',
          }}
        />
        <div
          className="ink-wash-blob ink-drift-b absolute -bottom-32 -right-20 w-[40rem] h-[40rem] rounded-full blur-3xl"
          style={{
            background:
              'radial-gradient(circle, rgba(188, 168, 148, 0.08) 0%, rgba(188, 168, 148, 0.025) 48%, transparent 74%)',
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
      {/* Warm tea-mist wash drifting gently on Xuan paper */}
      <div
        className="ink-wash-blob ink-drift-a absolute -top-24 left-[4%] w-[34rem] h-[34rem] rounded-full blur-3xl"
        style={{
          background:
            'radial-gradient(circle, rgba(196, 166, 142, 0.14) 0%, rgba(196, 166, 142, 0.045) 48%, transparent 74%)',
        }}
      />
      {/* Pale pine-soot smoke wash */}
      <div
        className="ink-wash-blob ink-drift-b absolute top-[18%] right-[-6%] w-[38rem] h-[38rem] rounded-full blur-3xl"
        style={{
          background:
            'radial-gradient(circle, rgba(112, 102, 92, 0.085) 0%, rgba(112, 102, 92, 0.028) 46%, transparent 74%)',
        }}
      />
      {/* Soft warm parchment cloud */}
      <div
        className="ink-wash-blob ink-drift-c absolute bottom-[-10%] left-[28%] w-[32rem] h-[32rem] rounded-full blur-3xl"
        style={{
          background:
            'radial-gradient(circle, rgba(206, 174, 152, 0.12) 0%, rgba(206, 174, 152, 0.035) 50%, transparent 74%)',
        }}
      />
    </div>
  );
}
