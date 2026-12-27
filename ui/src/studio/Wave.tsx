import { useId } from 'react';

// The same two families of curves identify search and the sign-in screen.
export function Wave() {
  const id = useId();
  return <svg className="a-wave" viewBox="0 0 400 184" fill="none" aria-hidden="true" preserveAspectRatio="none">
    <defs><linearGradient id={id}>
      <stop stopColor="#def6ff" stopOpacity="0" />
      <stop offset=".5" stopColor="#c7eaff" stopOpacity=".74" />
      <stop offset="1" stopColor="#92ffe2" stopOpacity=".93" />
    </linearGradient></defs>
    <g stroke={`url(#${id})`} strokeWidth=".85">
      {Array.from({ length: 31 }, (_, i) => <path key={i} opacity={0.33 + i / 60}
        d={`M-4 ${88 + i * .9} C106 ${79 - i * 1.4} 147 ${157 + i * 1.6} 226 ${76 + i * .8} S332 ${8 + i * 4.6} 418 ${58 - i * 2.6}`} />)}
    </g>
  </svg>;
}
