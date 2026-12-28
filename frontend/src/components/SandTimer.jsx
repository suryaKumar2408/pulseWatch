import { useId } from 'react';
import './SandTimer.css';

const GLASS = 'M28 16H72C72 44 54 58 53 70C54 82 72 96 72 124H28C28 96 46 82 47 70C46 58 28 44 28 16Z';

export default function SandTimer({ label = 'Loading', fullScreen = false }) {
  const id = useId();
  const url = (name) => `url(#${id}${name})`;

  return (
    <div className={fullScreen ? 'dh-timer dh-timer-full' : 'dh-timer'} role="status">
      <svg viewBox="0 0 100 140" aria-hidden="true">
        <defs>
          <linearGradient id={`${id}wood`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#B98552" />
            <stop offset="0.5" stopColor="#8A5A32" />
            <stop offset="1" stopColor="#5C3A1F" />
          </linearGradient>
          <linearGradient id={`${id}glass`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#7FA8A4" stopOpacity="0.45" />
            <stop offset="0.45" stopColor="#FFFFFF" stopOpacity="0.55" />
            <stop offset="1" stopColor="#5E8C88" stopOpacity="0.4" />
          </linearGradient>
          <linearGradient id={`${id}sand`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#B9873F" />
            <stop offset="0.5" stopColor="#E8C27A" />
            <stop offset="1" stopColor="#B07D38" />
          </linearGradient>
          <clipPath id={`${id}clip`}><path d={GLASS} /></clipPath>
        </defs>

        <ellipse cx="50" cy="137" rx="34" ry="3" fill="#14201F" opacity="0.12" />
        <path d={GLASS} fill={url('glass')} />
        <g clipPath={url('clip')}>
          <path className="dh-top" d="M20 34Q50 43 80 34V70H20Z" fill={url('sand')} />
          <path className="dh-bottom" d="M20 124V112Q50 84 80 112V124Z" fill={url('sand')} />
          <path className="dh-stream" d="M50 69V124" />
        </g>
        <path d={GLASS} fill="none" stroke="#3F625F" strokeWidth="1.2" />
        <path d="M33 20C34 40 42 52 46 61M33 120C34 102 40 92 45 85"
          fill="none" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" opacity="0.7" />
        {[18, 78].map((x) => (
          <rect key={x} x={x} y="14" width="4" height="112" rx="2" fill={url('wood')} />
        ))}
        {[6, 124].map((y) => (
          <rect key={y} x="12" y={y} width="76" height="10" rx="4" fill={url('wood')} />
        ))}
      </svg>
      <span className="dh-sr">{label}</span>
    </div>
  );
}
