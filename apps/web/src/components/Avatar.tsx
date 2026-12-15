/** 사진이 없으면 이름 첫 글자 + 이름에서 정한 고정 색 */
function hue(seed: string): number {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.codePointAt(0)!) % 360;
  return h;
}

export function Avatar({
  url,
  name,
  size = 32,
}: {
  url: string | null;
  name: string;
  size?: number;
}) {
  if (url) {
    return (
      <img
        className="avatar"
        src={url}
        alt=""
        width={size}
        height={size}
        referrerPolicy="no-referrer"
      />
    );
  }
  return (
    <span
      className="avatar avatar-fallback"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.42,
        background: `hsl(${hue(name)} 55% 50%)`,
      }}
      aria-hidden
    >
      {[...name][0]?.toUpperCase()}
    </span>
  );
}
