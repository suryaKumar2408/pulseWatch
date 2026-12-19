import { useEffect, useRef, useState } from 'react';
import { Bell, Globe2, ShieldCheck } from 'lucide-react';
import { Badge, Button, Card, Container, Heading, StatusBadge, Wordmark } from '../components/dh/primitives.jsx';
import '../styles/dh-theme.css';
import '../styles/dh-fonts.css';
import './DevThemePreview.css';

const PALETTES = ['ocean', 'cocoa', 'forest'];
const STORAGE_KEY = 'dh-theme-preview-palette';
const DEFAULT_LAB = { strength: 0.62, decay: 3.2, speed: 0.34 };

function readPalette() {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return PALETTES.includes(stored) ? stored : 'ocean';
  } catch {
    return 'ocean';
  }
}

function WaterLab() {
  const [settings, setSettings] = useState(DEFAULT_LAB);
  const [ripples, setRipples] = useState([]);
  const timers = useRef(new Set());

  useEffect(() => {
    const activeTimers = timers.current;
    const handleRipple = (event) => {
      const ripple = event.detail;
      if (!ripple?.labPreviewId) return;
      setRipples((current) => [...current.slice(-1), ripple]);
      const timer = window.setTimeout(() => {
        setRipples((current) => current.filter(({ labPreviewId }) => labPreviewId !== ripple.labPreviewId));
        activeTimers.delete(timer);
      }, 2400);
      activeTimers.add(timer);
    };

    window.addEventListener('ripple', handleRipple);
    return () => {
      window.removeEventListener('ripple', handleRipple);
      activeTimers.forEach((timer) => window.clearTimeout(timer));
      activeTimers.clear();
    };
  }, []);

  const fireTestRipple = () => {
    window.dispatchEvent(new CustomEvent('ripple', {
      detail: {
        x: 0.5,
        y: 0.5,
        strength: settings.strength,
        tone: 'accent',
        decay: settings.decay,
        speed: settings.speed,
        labPreviewId: `${Date.now()}-${Math.random()}`,
      },
    }));
  };

  const duration = Math.max(500, Math.min(2200, 650 / settings.speed * (3.2 / settings.decay)));

  return (
    <section className="dh-water-lab" aria-labelledby="dh-water-lab-title">
      <div className="dh-water-lab-copy">
        <div>
          <Badge>Water lab</Badge>
          <h2 id="dh-water-lab-title">Tune a ripple</h2>
          <p>Adjust the water response and fire a local preview.</p>
        </div>
        <Button variant="accent" onClick={fireTestRipple}>Fire test ripple</Button>
      </div>

      <div className="dh-water-lab-controls">
        {[
          ['strength', 'Ripple strength', 0.1, 1, 0.01],
          ['decay', 'Decay', 0.5, 8, 0.1],
          ['speed', 'Wave speed', 0.1, 1.2, 0.01],
        ].map(([key, label, min, max, step]) => (
          <label className="dh-water-lab-control" key={key}>
            <span>{label}</span>
            <input
              type="range"
              min={min}
              max={max}
              step={step}
              value={settings[key]}
              onChange={(event) => setSettings((current) => ({
                ...current,
                [key]: Number(event.target.value),
              }))}
            />
            <output>{settings[key].toFixed(key === 'decay' ? 1 : 2)}</output>
          </label>
        ))}
      </div>

      <div className="dh-water-lab-preview" role="img" aria-label="Ripple feel preview">
        <span className="dh-water-lab-origin" aria-hidden="true" />
        {ripples.map(({ labPreviewId, strength }) => (
          <span
            className="dh-water-lab-wave"
            key={labPreviewId}
            style={{
              left: '50%',
              top: '50%',
              '--dh-water-wave-alpha': Math.min(0.85, strength),
              animationDuration: `${duration}ms`,
            }}
            aria-hidden="true"
          />
        ))}
      </div>
    </section>
  );
}

export default function DevThemePreview() {
  const [selectedPalette, setSelectedPalette] = useState(readPalette);

  const selectPalette = (palette) => {
    setSelectedPalette(palette);
    try {
      window.localStorage.setItem(STORAGE_KEY, palette);
    } catch {
      // The selected palette still works for this page load without storage access.
    }
  };

  return (
    <main className="dh dh-theme-page" data-dh-palette={selectedPalette}>
      <Container className="dh-theme-preview-container">
        <header className="dh-theme-preview-header">
          <div>
            <Badge>Development preview</Badge>
            <Heading as="h1" accentWord="palette">Downhint palette preview</Heading>
            <p>Compare the three scoped colour presets and their interface states.</p>
          </div>
          <label className="dh-theme-switcher">
            <span>Active palette</span>
            <select
              value={selectedPalette}
              onChange={(event) => selectPalette(event.target.value)}
              aria-label="Active palette"
            >
              {PALETTES.map((palette) => (
                <option key={palette} value={palette}>{palette}</option>
              ))}
            </select>
          </label>
        </header>

        <div className="dh-theme-palette-grid">
          {PALETTES.map((palette) => (
            <section
              className="dh dh-theme-palette"
              data-dh-palette={palette}
              key={palette}
              aria-label={`${palette} palette`}
            >
              <div className="dh-theme-palette-title">
                <h2>{palette}</h2>
                <span>{palette === selectedPalette ? 'Selected' : 'Preset'}</span>
              </div>

              <Wordmark />
              <Heading as="h3" accentWord="signal">Know your signal</Heading>
              <p className="dh-theme-body-copy">
                A clear view of website and API health, with status labels that keep their meaning.
              </p>

              <div className="dh-theme-buttons">
                <Button>Primary</Button>
                <Button variant="secondary">Secondary</Button>
                <Button variant="accent">Accent</Button>
              </div>

              <Card className="dh-theme-sample-card">
                <div className="dh-theme-sample-title">
                  <Globe2 size={18} strokeWidth={1.5} aria-hidden="true" />
                  <strong>Production website</strong>
                </div>
                <span className="dh-theme-mono">www.example.com</span>
                <div className="dh-theme-statuses">
                  <StatusBadge status="up" />
                  <StatusBadge status="degraded" />
                  <StatusBadge status="down" />
                </div>
              </Card>

              <label className="dh-theme-input">
                <span>Notification email</span>
                <input type="email" placeholder="team@example.com" />
              </label>

              <div className="dh-theme-preview-note">
                <ShieldCheck size={17} strokeWidth={1.5} aria-hidden="true" />
                <span>Contrast checked for this palette</span>
              </div>
              <div className="dh-theme-preview-note">
                <Bell size={17} strokeWidth={1.5} aria-hidden="true" />
                <span>Status uses a text label and a fixed status colour</span>
              </div>
            </section>
          ))}
        </div>
        <WaterLab />
      </Container>
    </main>
  );
}
