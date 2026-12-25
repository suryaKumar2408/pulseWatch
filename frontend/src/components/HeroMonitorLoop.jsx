import { useEffect, useRef, useState } from 'react';
import { Card } from './dh/primitives.jsx';
import { useInView } from './dh/hooks.js';

const PHASE_DURATIONS = {
  up: 2500,
  down: 1000,
  alert: 3500,
  recovered: 1500,
  hold: 1500,
};

const PHASES = ['up', 'down', 'alert', 'recovered', 'hold'];
const LATENCY_SAMPLES = [212, 204, 221, 198, 226, 209, 217];
const ALERT_TEXT =
  'Downhint: Patel Dental is down. The server did not answer within 10 seconds. ' +
  'Likely cause: hosting or DNS. First step: open your hosting panel and check the server status.';

const SPARKLINE_PATHS = {
  up: 'M2 20h28l8-11 10 18 10-15 8 8h34l8-7 9 11 8-6h48l8-9 9 14 8-5h40',
  down: 'M2 22h236',
  recovered: 'M2 22h48l10-15 11 19 10-13 9 5h34l8-6 9 10 8-4h34l7-5 8 7h36',
};

const BACK_CLIENTS = [
  { name: 'Green Leaf Cafe', modifier: 'far' },
  { name: 'Studio North', modifier: 'near' },
];

export default function HeroMonitorLoop({
  prefersReducedMotion = false,
  cardRef,
}) {
  const wrapperRef = useRef(null);
  const isInView = useInView(wrapperRef, { threshold: 0.15, once: false });
  const [isTabVisible, setIsTabVisible] = useState(
    () => (typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'),
  );
  const [phaseIndex, setPhaseIndex] = useState(0);
  const [cycle, setCycle] = useState(0);
  const [latencyIndex, setLatencyIndex] = useState(0);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const handleVisibility = () => {
      setIsTabVisible(document.visibilityState !== 'hidden');
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  const isRunning = !prefersReducedMotion && isInView && isTabVisible;
  const activePhase = prefersReducedMotion ? 'alert' : PHASES[phaseIndex];

  useEffect(() => {
    if (!isRunning) return undefined;
    const currentPhase = PHASES[phaseIndex];
    const timer = window.setTimeout(() => {
      setPhaseIndex((prev) => {
        const next = (prev + 1) % PHASES.length;
        if (next === 0) setCycle((c) => c + 1);
        return next;
      });
    }, PHASE_DURATIONS[currentPhase]);
    return () => window.clearTimeout(timer);
  }, [isRunning, phaseIndex]);

  useEffect(() => {
    if (!isRunning) return undefined;
    const currentPhase = PHASES[phaseIndex];
    if (currentPhase !== 'up' && currentPhase !== 'hold') return undefined;
    const ticker = window.setInterval(() => {
      setLatencyIndex((prev) => (prev + 1) % LATENCY_SAMPLES.length);
    }, 850);
    return () => window.clearInterval(ticker);
  }, [isRunning, phaseIndex]);

  const isDown = activePhase === 'down' || activePhase === 'alert';
  const isRecovered = activePhase === 'recovered';
  const showAlert = activePhase === 'alert' || isRecovered;
  const shouldDrawInitial = cycle === 0 && activePhase === 'up';
  const latencyText = isDown
    ? 'Timeout'
    : isRecovered
      ? '214 ms'
      : `${LATENCY_SAMPLES[latencyIndex]} ms`;

  return (
    <div
      ref={wrapperRef}
      className="dh-hero-loop"
      data-phase={activePhase}
      data-paused={isRunning ? 'false' : 'true'}
      role="img"
      aria-label="Animated preview: Downhint detects a site going down and sends an alert"
    >
      <div className="dh-hero-loop__scene" aria-hidden="true">
        <div className="dh-hero-loop__stack" ref={cardRef}>
          {BACK_CLIENTS.map((client) => (
            <div
              key={client.name}
              className={`dh-card dh-hero-loop__back-card dh-hero-loop__back-card--${client.modifier}`}
            >
              <span>{client.name}</span>
              <span className="dh-status-badge dh-status-badge--up">
                <span className="dh-status-badge__dot" />
                <span>Up</span>
              </span>
            </div>
          ))}

          <Card className="dh-monitor-card dh-hero-loop__main-card">
            <div className="dh-monitor-card__heading">
              <span>Patel Dental</span>
              <span className="dh-hero-loop__pill-slot">
                <span
                  className={`dh-status-badge dh-status-badge--up dh-hero-loop__pill${isDown ? ' is-hidden' : ''}`}
                >
                  <span className="dh-status-badge__dot" />
                  <span>Up</span>
                </span>
                <span
                  className={`dh-status-badge dh-status-badge--down dh-hero-loop__pill dh-hero-loop__pill--down${isDown ? '' : ' is-hidden'}`}
                >
                  <span className="dh-status-badge__dot" />
                  <span>Down</span>
                </span>
              </span>
            </div>

            <div className={`dh-monitor-card__latency dh-hero-loop__latency${isDown ? ' is-down' : ''}`}>
              {latencyText}
            </div>

            <svg
              className="dh-heartbeat dh-hero-loop__sparkline"
              viewBox="0 0 240 32"
              fill="none"
            >
              <path
                className={`dh-hero-loop__line dh-hero-loop__line--up${!isDown && !isRecovered ? ' is-active' : ''}${shouldDrawInitial ? ' is-drawing' : ''}`}
                d={SPARKLINE_PATHS.up}
                pathLength="1"
              />
              <path
                className={`dh-hero-loop__line dh-hero-loop__line--down${isDown ? ' is-active' : ''}`}
                d={SPARKLINE_PATHS.down}
                pathLength="1"
              />
              <path
                className={`dh-hero-loop__line dh-hero-loop__line--recovered${isRecovered ? ' is-active is-drawing-fast' : ''}`}
                d={SPARKLINE_PATHS.recovered}
                pathLength="1"
              />
            </svg>
          </Card>

          <div
            className={`dh-card dh-hero-loop__alert${showAlert ? ' is-visible' : ''}${isRecovered ? ' is-resolved' : ''}`}
          >
            <div className="dh-hero-loop__alert-meta">
              <span className="dh-hero-loop__alert-channel">
                <span className={`dh-hero-loop__alert-dot${isRecovered ? ' is-resolved' : ''}`} />
                Telegram / Slack / Email
              </span>
              <span className={`dh-hero-loop__resolved-tag${isRecovered ? ' is-visible' : ''}`}>
                Resolved
              </span>
            </div>
            <p className="dh-hero-loop__alert-text">{ALERT_TEXT}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
