import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CircleAlert,
  FileText,
} from 'lucide-react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { BRAND } from '../config/brand.js';
import { LANDING_CONTENT } from '../content/landing.js';
import { useAuth } from '../hooks/useAuth';
import {
  Button,
  Card,
  Container,
  Section,
  StatusBadge,
  Wordmark,
} from '../components/dh/primitives.jsx';
import {
  useInView,
  useIsCoarsePointer,
  usePrefersReducedMotion,
} from '../components/dh/hooks.js';
import { navigateWithLandingTransition } from './routeTransitions.js';
import HeroMonitorLoop from '../components/HeroMonitorLoop.jsx';
import '../styles/dh-theme.css';
import '../styles/dh-fonts.css';
import '../components/water/water.css';
import './LandingPage.css';

const RippleOverlay = lazy(() => import('../components/water/RippleOverlay.jsx'));
function useRippleAfterInteraction(enabled) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!enabled) return undefined;

    let idleId = 0;
    let idleDelay = 0;
    let fallbackTimer = 0;
    let cancelled = false;
    let interacted = false;
    let completed = false;

    const removeListeners = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', scheduleIdle);
      window.removeEventListener('scroll', scheduleIdle);
      window.removeEventListener('keydown', scheduleIdle);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
    const mountRipple = () => {
      if (cancelled || completed || document.visibilityState === 'hidden') return;
      completed = true;
      removeListeners();
      window.clearTimeout(idleDelay);
      window.clearTimeout(fallbackTimer);
      if (idleId && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
      setReady(true);
    };
    const scheduleAfterQuiet = () => {
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(mountRipple, { timeout: 1500 });
        fallbackTimer = window.setTimeout(mountRipple, 1800);
      } else {
        fallbackTimer = window.setTimeout(mountRipple, 400);
      }
    };
    function scheduleIdle() {
      if (document.visibilityState === 'hidden') return;
      interacted = true;
      window.clearTimeout(idleDelay);
      window.clearTimeout(fallbackTimer);
      if (idleId && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
      idleDelay = window.setTimeout(scheduleAfterQuiet, 650);
    }
    function onPointerMove() {
      window.removeEventListener('pointermove', onPointerMove);
      scheduleIdle();
    }
    function onVisibilityChange() {
      if (document.visibilityState === 'hidden') {
        window.clearTimeout(idleDelay);
        window.clearTimeout(fallbackTimer);
        if (idleId && typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(idleId);
        }
      } else if (interacted) {
        scheduleIdle();
      }
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', scheduleIdle, { passive: true });
    window.addEventListener('scroll', scheduleIdle, { passive: true });
    window.addEventListener('keydown', scheduleIdle);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      removeListeners();
      window.clearTimeout(idleDelay);
      window.clearTimeout(fallbackTimer);
      if (idleId && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
    };
  }, [enabled]);

  return ready;
}

function LandingRouteLink({ to, onClick, ...props }) {
  const navigate = useNavigate();
  const prefersReducedMotion = usePrefersReducedMotion();
  const handleClick = (event) => {
    onClick?.(event);
    navigateWithLandingTransition({
      event,
      to,
      navigate,
      prefersReducedMotion,
    });
  };

  return <Link to={to} {...props} onClick={handleClick} />;
}

function HeadingLines({
  as: Component = 'h2',
  lines,
  accentWord,
  className = '',
  id,
}) {
  const accessibleName = lines.join(' ');

  return (
    <Component
      id={id}
      className={`dh-heading dh-line-heading${className ? ` ${className}` : ''}`}
      aria-label={accessibleName}
    >
      {lines.map((line) => {
        const accentIndex = accentWord ? line.indexOf(accentWord) : -1;
        const contents = accentIndex < 0
          ? line
          : (
            <>
              {line.slice(0, accentIndex)}
              <em>{line.slice(accentIndex, accentIndex + accentWord.length)}</em>
              {line.slice(accentIndex + accentWord.length)}
            </>
          );

        return (
          <span className="dh-heading-line" key={line}>
            <span
              className="dh-heading-line__inner"
            >
              {contents}
            </span>
          </span>
        );
      })}
    </Component>
  );
}

function useCountUp(ref, value, prefersReducedMotion) {
  const inView = useInView(ref, { threshold: 0.25 });
  const [current, setCurrent] = useState(value);

  useEffect(() => {
    if (!inView) return undefined;
    if (prefersReducedMotion) {
      const frame = window.requestAnimationFrame(() => setCurrent(value));
      return () => window.cancelAnimationFrame(frame);
    }

    let startedAt;
    let frame = 0;
    const update = (time) => {
      if (startedAt === undefined) startedAt = time;
      const progress = Math.min(1, (time - startedAt) / 720);
      const eased = 1 - ((1 - progress) ** 3);
      setCurrent(Math.round(value * eased));
      if (progress < 1) frame = window.requestAnimationFrame(update);
    };
    frame = window.requestAnimationFrame(update);
    return () => window.cancelAnimationFrame(frame);
  }, [inView, prefersReducedMotion, value]);

  return current;
}

function CountUp({ value, suffix = '', prefix = '', label, format }) {
  const ref = useRef(null);
  const prefersReducedMotion = usePrefersReducedMotion();
  const current = useCountUp(ref, value, prefersReducedMotion);
  const visibleValue = format ? format(current) : `${prefix}${current}${suffix}`;
  const accessibleLabel = label || `${prefix}${value}${suffix}`;

  return (
    <span ref={ref} aria-label={accessibleLabel} aria-live="off">
      {visibleValue}
    </span>
  );
}

function Header() {
  const headerRef = useRef(null);

  useEffect(() => {
    let previousY = window.scrollY;
    const updateHeader = () => {
      const currentY = window.scrollY;
      const header = headerRef.current;
      if (!header) return;
      const focusedInside = headerRef.current?.contains(document.activeElement);
      let hidden = header.dataset.hidden === 'true';
      if (focusedInside) {
        hidden = false;
      } else if (currentY < 48 || currentY < previousY - 5) {
        hidden = false;
      } else if (currentY > previousY + 7) {
        hidden = true;
      }
      if (header.dataset.hidden !== String(hidden)) {
        header.dataset.hidden = String(hidden);
        if (hidden) {
          header.setAttribute('aria-hidden', 'true');
          header.inert = true;
        } else {
          header.removeAttribute('aria-hidden');
          header.inert = false;
        }
      }
      previousY = currentY;
    };

    window.addEventListener('scroll', updateHeader, { passive: true });
    return () => window.removeEventListener('scroll', updateHeader);
  }, []);

  return (
    <header
      ref={headerRef}
      className="dh-site-header"
      data-hidden="false"
    >
      <Container className="dh-header-inner">
        <Link className="dh-brand-link" to="/" aria-label={`${BRAND.name} home`}>
          <Wordmark />
        </Link>
        <nav className="dh-main-nav" aria-label={LANDING_CONTENT.navigation.ariaLabel}>
          {LANDING_CONTENT.navigation.links.map((item) => (
            <a key={item.label} href={item.href}>{item.label}</a>
          ))}
        </nav>
        <div className="dh-header-actions">
          {/* AUTH_PAGES_DISABLED: temporarily hide standalone Login button
          <LandingRouteLink className="dh-login-link" to="/login">
            {LANDING_CONTENT.navigation.login}
          </LandingRouteLink>
          */}
          {/* AUTH_PAGES_DISABLED: route directly to app home page (/clients) */}
          <Button as={LandingRouteLink} to="/clients">
            {LANDING_CONTENT.navigation.start}
          </Button>
        </div>
      </Container>
    </header>
  );
}

function HeroHeading({ lines, accentWord, className = '', id }) {
  const fullText = lines.join(' ');
  const accentIndex = accentWord ? fullText.indexOf(accentWord) : -1;
  const beforeAccent = accentIndex < 0 ? fullText : fullText.slice(0, accentIndex).trimEnd();
  const accent = accentIndex < 0 ? '' : fullText.slice(accentIndex, accentIndex + accentWord.length);
  const afterAccent = accentIndex < 0 ? '' : fullText.slice(accentIndex + accentWord.length);
  const lastSpaceIndex = beforeAccent.lastIndexOf(' ');
  const lineOne = lastSpaceIndex < 0 ? beforeAccent : beforeAccent.slice(0, lastSpaceIndex);
  const lineTwoLead = lastSpaceIndex < 0 ? '' : beforeAccent.slice(lastSpaceIndex + 1);

  return (
    <h1
      id={id}
      className={`dh-heading dh-line-heading${className ? ` ${className}` : ''}`}
      aria-label={fullText}
    >
      <span className="dh-heading-line">
        <span className="dh-heading-line__inner">{lineOne}</span>
      </span>
      <span className="dh-heading-line">
        <span className="dh-heading-line__inner">
          {lineTwoLead}
          {'\u00A0'}
          <em>{accent}</em>
          {afterAccent}
        </span>
      </span>
    </h1>
  );
}

function Hero({ heroVisualRef, prefersReducedMotion, isCoarsePointer }) {
  const monitorCardRef = useRef(null);
  const content = LANDING_CONTENT.hero;

  useEffect(() => {
    const visual = heroVisualRef.current;
    const card = monitorCardRef.current;
    if (!visual || !card) return undefined;
    const handlePointerMove = (event) => {
      if (prefersReducedMotion || isCoarsePointer || event.pointerType === 'touch') return;
      const bounds = visual.getBoundingClientRect();
      const x = ((event.clientX - bounds.left) / bounds.width - 0.5) * 10;
      const y = ((event.clientY - bounds.top) / bounds.height - 0.5) * 8;
      card.style.setProperty('--drift-x', `${x}px`);
      card.style.setProperty('--drift-y', `${y}px`);
    };
    const resetPointer = () => {
      card.style.setProperty('--drift-x', '0px');
      card.style.setProperty('--drift-y', '0px');
    };

    visual.addEventListener('pointermove', handlePointerMove, { passive: true });
    visual.addEventListener('pointerleave', resetPointer, { passive: true });
    return () => {
      visual.removeEventListener('pointermove', handlePointerMove);
      visual.removeEventListener('pointerleave', resetPointer);
    };
  }, [heroVisualRef, isCoarsePointer, prefersReducedMotion]);

  return (
    <Section className="dh-hero" aria-labelledby="hero-title">
      <Container className="dh-hero-inner">
        <div className="dh-hero-copy">
          <p className="dh-hero-eyebrow">
            {content.eyebrow}
          </p>
          <HeroHeading
            id="hero-title"
            className="dh-hero-heading"
            lines={content.headlineLines}
            accentWord={content.accentWord}
          />
          <p className="dh-hero-description">{content.description}</p>
          <div className="dh-hero-actions">
            {/* AUTH_PAGES_DISABLED: route directly to app home page (/clients) */}
            <Button as={LandingRouteLink} to="/clients">
              {content.primaryAction}
              <ArrowRight size={17} strokeWidth={1.5} aria-hidden="true" />
            </Button>
            <a className="dh-text-link" href="#sample-report">
              {content.secondaryAction}
              <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
            </a>
          </div>
          <p className="dh-hero-note">{content.note}</p>
        </div>

        <div
          className="dh-hero-visual"
          ref={heroVisualRef}
        >
          <HeroMonitorLoop
            prefersReducedMotion={prefersReducedMotion}
            cardRef={monitorCardRef}
          />
        </div>
      </Container>
    </Section>
  );
}

function StoryBeat({ className = '', children, ...props }) {
  return (
    <article
      className={`dh-story__beat dh-card${className ? ` ${className}` : ''}`}
      {...props}
    >
      {children}
    </article>
  );
}

function Story() {
  const content = LANDING_CONTENT.story;
  const prefersReducedMotion = usePrefersReducedMotion();
  const isMobile = typeof window !== 'undefined'
    && window.matchMedia('(max-width: 767px)').matches;
  const layout = prefersReducedMotion ? 'static' : isMobile ? 'mobile' : 'scroll';

  useEffect(() => {
    const story = document.querySelector('.dh-landing #story');
    if (
      !story
      || prefersReducedMotion
      || isMobile
      || typeof IntersectionObserver === 'undefined'
    ) {
      return undefined;
    }

    const observers = [];
    const observeSteps = () => {
      observers.forEach((observer) => observer.disconnect());
      observers.length = 0;
      const viewportHeight = window.innerHeight;
      [0.74, 0.5, 0.26].forEach((position, index) => {
        const top = Math.round(viewportHeight * position);
        const bottom = Math.max(0, viewportHeight - top - 1);
        const observer = new IntersectionObserver(([entry]) => {
          if (entry.isIntersecting) story.dataset.step = String(index + 1);
        }, {
          rootMargin: `-${top}px 0px -${bottom}px 0px`,
          threshold: 0,
        });
        observer.observe(story);
        observers.push(observer);
      });
    };

    observeSteps();
    window.addEventListener('resize', observeSteps, { passive: true });
    return () => {
      window.removeEventListener('resize', observeSteps);
      observers.forEach((observer) => observer.disconnect());
    };
  }, [isMobile, prefersReducedMotion]);

  return (
    <Section
      id="story"
      className="dh-story"
      aria-label={content.ariaLabel}
      data-story-layout={layout}
      data-step="1"
    >
      <Container className="dh-story-inner">
        <HeadingLines
          className="dh-story-heading"
          lines={content.headingLines}
          accentWord={content.accentWord}
        />
        <div className="dh-story__stage">
          <StoryBeat className="dh-story__beat--calm">
            <h3>{content.calmTitle}</h3>
            <div className="dh-client-ponds" role="list">
              {content.clients.map((client) => (
                <Card className="dh-client-pond" key={client} role="listitem">
                  <span>{client}</span>
                  <StatusBadge status="up" label={content.upLabel} />
                </Card>
              ))}
            </div>
          </StoryBeat>

          <StoryBeat className="dh-story__beat--down">
            <h3>{content.downTitle}</h3>
            <Card className="dh-story__down-card">
              <div className="dh-story-client-name">{content.clients[0]}</div>
              <div className="dh-story-down-signal" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              <StatusBadge status="down" label={content.downLabel} />
            </Card>
          </StoryBeat>

          <StoryBeat className="dh-story__beat--recovered">
            <Card className="dh-story-alert">
              <div className="dh-story-alert__topline">
                <CircleAlert size={18} strokeWidth={1.5} aria-hidden="true" />
                <span>{content.alertLabel}</span>
              </div>
              <p>{content.alert}</p>
              <div className="dh-story-recovered">
                <StatusBadge status="up" label={content.upLabel} />
                <p className="dh-story__recovery-note">
                  {content.recoveredPrefix}
                  <CountUp
                    value={content.recoveredMinutes}
                    suffix={content.recoveredSuffix}
                    label={`${content.recoveredMinutes} minutes`}
                  />
                </p>
              </div>
            </Card>
          </StoryBeat>
        </div>
      </Container>
    </Section>
  );
}

function FeatureVisual({ visual }) {
  if (visual.kind === 'alert') {
    return (
      <div className="dh-feature-visual dh-feature-visual--alert" aria-hidden="true">
        <CircleAlert size={18} strokeWidth={1.5} />
        <span>{visual.label}</span>
        <strong>{visual.value}</strong>
      </div>
    );
  }
  if (visual.kind === 'keyword') {
    return (
      <div className="dh-feature-visual dh-feature-visual--keyword" aria-hidden="true">
        <span>{visual.label}</span>
        <p><mark>{visual.highlight}</mark> {visual.value.replace(`${visual.highlight} `, '')}</p>
      </div>
    );
  }
  if (visual.kind === 'certificate') {
    return (
      <div className="dh-feature-visual dh-feature-visual--certificate" aria-hidden="true">
        <svg viewBox="0 0 100 100" fill="none">
          <circle className="dh-certificate-ring" cx="50" cy="50" r="37" />
          <circle className="dh-certificate-ring__value" cx="50" cy="50" r="37" />
        </svg>
        <span><strong>{visual.days}</strong>{visual.label}</span>
      </div>
    );
  }
  if (visual.kind === 'uptime') {
    return (
      <div className="dh-feature-visual dh-feature-visual--uptime" aria-hidden="true">
        <div className="dh-uptime-bars-small">
          {Array.from({ length: visual.days }, (_, index) => <span key={index} />)}
        </div>
        <span>{visual.label}</span>
      </div>
    );
  }
  return (
    <div className="dh-feature-visual dh-feature-visual--report" aria-hidden="true">
      <div className="dh-report-icon"><FileText size={20} strokeWidth={1.5} /></div>
      <div>
        <span>{visual.label}</span>
        <strong>{visual.client}</strong>
      </div>
      <Check size={18} strokeWidth={1.5} />
    </div>
  );
}

function FeatureCard({ feature, index, prefersReducedMotion, isCoarsePointer }) {
  const cardRef = useRef(null);

  useEffect(() => {
    const card = cardRef.current;
    if (!card || isCoarsePointer || prefersReducedMotion) return undefined;

    const resetTilt = () => {
      card.style.setProperty('--tilt-x', '0deg');
      card.style.setProperty('--tilt-y', '0deg');
    };
    const handlePointerMove = (event) => {
      if (event.pointerType === 'touch') return;
      const bounds = card.getBoundingClientRect();
      const x = (event.clientX - bounds.left) / bounds.width;
      const y = (event.clientY - bounds.top) / bounds.height;
      card.style.setProperty('--tilt-x', `${(0.5 - y) * 12}deg`);
      card.style.setProperty('--tilt-y', `${(x - 0.5) * 12}deg`);
    };

    card.addEventListener('pointermove', handlePointerMove, { passive: true });
    card.addEventListener('pointerleave', resetTilt, { passive: true });
    return () => {
      card.removeEventListener('pointermove', handlePointerMove);
      card.removeEventListener('pointerleave', resetTilt);
    };
  }, [isCoarsePointer, prefersReducedMotion]);

  return (
    <article
      ref={cardRef}
      className="dh-feature-card dh-card"
      style={{
        '--stack-index': index,
      }}
      aria-labelledby={`feature-title-${index}`}
    >
      <div className="dh-feature-card__content">
        <span className="dh-feature-index">0{index + 1}</span>
        <div className="dh-feature-card__copy">
          <h3 id={`feature-title-${index}`}>{feature.title}</h3>
          <p>{feature.description}</p>
        </div>
        <FeatureVisual visual={feature.visual} />
      </div>
    </article>
  );
}

function Features() {
  const content = LANDING_CONTENT.features;
  const prefersReducedMotion = usePrefersReducedMotion();
  const isCoarsePointer = useIsCoarsePointer();

  return (
    <Section id="features" className="dh-features" aria-labelledby="features-title">
      <Container>
        <HeadingLines
          id="features-title"
          className="dh-section-heading"
          lines={content.headingLines}
          accentWord={content.accentWord}
        />
        <div className="dh-feature-stack">
          {content.cards.map((feature, index) => (
            <FeatureCard
              feature={feature}
              index={index}
              key={feature.title}
              prefersReducedMotion={prefersReducedMotion}
              isCoarsePointer={isCoarsePointer}
            />
          ))}
        </div>
      </Container>
    </Section>
  );
}

function UptimeHistory({ days, label }) {
  const ref = useRef(null);
  const inView = useInView(ref, { threshold: 0.25 });

  return (
    <div
      ref={ref}
      className={`dh-client-uptime${inView ? ' is-in-view' : ''}`}
      role="group"
      aria-label={label}
      data-days={days}
    >
      <div className="dh-client-uptime__clip">
        <div className="dh-client-uptime__bars">
          {Array.from({ length: days }, (_, index) => (
            <span
              key={index}
              role="img"
              aria-label={`${LANDING_CONTENT.clientStatus.barLabel} ${index + 1}`}
            />
          ))}
        </div>
      </div>
      <div className="dh-client-uptime__labels">
        <span>{LANDING_CONTENT.clientStatus.daysAgo}</span>
        <strong>
          <CountUp
            value={days}
            suffix={LANDING_CONTENT.clientStatus.historyMetricSuffix}
            label={`${days}${LANDING_CONTENT.clientStatus.historyMetricSuffix}`}
          />
        </strong>
        <span>{LANDING_CONTENT.clientStatus.today}</span>
      </div>
    </div>
  );
}

function ClientStatus() {
  const content = LANDING_CONTENT.clientStatus;
  const isCoarsePointer = useIsCoarsePointer();

  return (
    <Section
      id="sample-report"
      className="dh-client-status-section"
      aria-labelledby="client-status-title"
    >
      <Container>
        <HeadingLines
          id="client-status-title"
          className="dh-section-heading"
          lines={content.headingLines}
          accentWord={content.accentWord}
        />
        <div className="dh-client-status-layout">
          <div className="dh-client-status-copy">
            <p>{content.description}</p>
            <Button as={Link} to="/status/demo" variant="secondary">
              {content.openExample}
              <ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" />
            </Button>
          </div>
          <article
            className={`dh-client-status-mock${isCoarsePointer ? ' is-coarse' : ''}`}
          >
            <div className="dh-client-status-mock__header">
              <span className="dh-client-status-mark" aria-hidden="true" />
              <span>{content.brandLabel}</span>
            </div>
            <div className="dh-client-status-mock__body">
              <h3>{content.title}</h3>
              <p>{content.websiteLabel} <span>{content.websiteUrl}</span></p>
              <div className="dh-client-status-banner" role="status">
                <span aria-hidden="true" />
                <strong>{content.banner}</strong>
              </div>
              <UptimeHistory
                days={content.historyDays}
                label={content.historyLabel}
              />
            </div>
          </article>
        </div>
      </Container>
    </Section>
  );
}

function Pricing() {
  const content = LANDING_CONTENT.pricing;

  return (
    <Section id="pricing" className="dh-pricing" aria-labelledby="pricing-title">
      <Container>
        <HeadingLines
          id="pricing-title"
          className="dh-section-heading"
          lines={content.headingLines}
          accentWord={content.accentWord}
        />
        <Card className="dh-pricing-card">
          <div className="dh-pricing-card__price">
            <p className="dh-pricing-headline">{content.mainText}</p>
            <p className="dh-pricing-subtext">{content.subText}</p>
          </div>
          <div className="dh-pricing-group">
            <h3 className="dh-pricing-group__label">{content.includedHeading}</h3>
            <ul className="dh-pricing-includes">
              {content.included.map((line) => (
                <li key={line}>
                  <Check size={17} strokeWidth={1.5} aria-hidden="true" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="dh-pricing-group dh-pricing-group--muted">
            <h3 className="dh-pricing-group__label">{content.comingSoonHeading}</h3>
            <ul className="dh-pricing-coming-soon">
              {content.comingSoon.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          {/* AUTH_PAGES_DISABLED: route directly to app home page (/clients) */}
          <Button as={LandingRouteLink} to="/clients">
            {content.action}
            <ArrowRight size={17} strokeWidth={1.5} aria-hidden="true" />
          </Button>
          <p className="dh-pricing-note">{content.note}</p>
        </Card>
      </Container>
    </Section>
  );
}

function FAQ() {
  const [openIndex, setOpenIndex] = useState(-1);
  const content = LANDING_CONTENT.faq;

  return (
    <Section id="faq" className="dh-faq" aria-labelledby="faq-title">
      <Container className="dh-faq-inner">
        <HeadingLines
          id="faq-title"
          className="dh-section-heading"
          lines={content.headingLines}
          accentWord={content.accentWord}
        />
        <div className="dh-faq-list">
          {content.items.map((item, index) => {
            const isOpen = openIndex === index;
            const panelId = `faq-answer-${index + 1}`;

            return (
              <div className="dh-faq-item" key={item.question}>
                <h3>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setOpenIndex(isOpen ? -1 : index)}
                  >
                    <span>{item.question}</span>
                    <span className="dh-faq-icon" aria-hidden="true">{isOpen ? '−' : '+'}</span>
                  </button>
                </h3>
                <div className="dh-faq-answer" id={panelId} hidden={!isOpen}>
                  <p>{item.answer}</p>
                </div>
              </div>
            );
          })}
        </div>
      </Container>
    </Section>
  );
}

function Closing() {
  const content = LANDING_CONTENT.closing;
  const closingRef = useRef(null);
  const inView = useInView(closingRef, { threshold: 0.2, once: true });

  return (
    <Section className="dh-closing" aria-labelledby="closing-title">
      <Container
        className="dh-closing-inner"
        ref={closingRef}
        data-in-view={inView ? 'true' : 'false'}
      >
        <div className="dh-closing-copy">
          <HeadingLines
            id="closing-title"
            className="dh-section-heading"
            lines={content.headingLines}
            accentWord={content.accentWord}
          />
          <p className="dh-closing-description">{content.description}</p>
        </div>
        {/* AUTH_PAGES_DISABLED: route directly to app home page (/clients) */}
        <Button as={LandingRouteLink} to="/clients">
          {content.action}
          <ArrowRight size={17} strokeWidth={1.5} aria-hidden="true" />
        </Button>
      </Container>
    </Section>
  );
}

function Footer() {
  return (
    <footer className="dh-footer">
      <Container className="dh-footer-inner">
        <Link className="dh-brand-link" to="/" aria-label={`${BRAND.name} home`}>
          <Wordmark />
        </Link>
        <nav className="dh-footer-nav" aria-label={LANDING_CONTENT.footer.navAriaLabel}>
          {LANDING_CONTENT.footer.links.map((item) => (
            item.href.startsWith('#')
              ? <a href={item.href} key={item.label}>{item.label}</a>
              : <Link to={item.href} key={item.label}>{item.label}</Link>
          ))}
        </nav>
        <span className="dh-footer-brand-line">{LANDING_CONTENT.footer.brandLine}</span>
      </Container>
    </footer>
  );
}

export default function LandingPage() {
  const { user, loading, isLoading } = useAuth();
  const authLoading = loading !== undefined ? loading : isLoading;
  const prefersReducedMotion = usePrefersReducedMotion();
  const isCoarsePointer = useIsCoarsePointer();
  const rippleReady = useRippleAfterInteraction(!prefersReducedMotion);
  const heroVisualRef = useRef(null);

  useEffect(() => {
    if (!rippleReady || prefersReducedMotion) return undefined;

    const timeout = window.setTimeout(() => {
      const bounds = heroVisualRef.current?.getBoundingClientRect();
      if (!bounds) return;
      window.dispatchEvent(new CustomEvent('ripple', {
        detail: {
          x: bounds.left + bounds.width * 0.58,
          y: bounds.top + bounds.height * 0.45,
          strength: 0.68,
          tone: 'accent',
        },
      }));
    }, 850);
    return () => window.clearTimeout(timeout);
  }, [prefersReducedMotion, rippleReady]);

  if (!authLoading && user) {
    return <Navigate to="/dashboard" replace />;
  }

  return (
    <div
      className="dh dh-landing"
      data-dh-palette="ocean"
      data-motion={prefersReducedMotion ? 'reduced' : 'full'}
      data-pointer={isCoarsePointer ? 'coarse' : 'fine'}
    >
      {rippleReady && !prefersReducedMotion && (
        <Suspense fallback={null}>
          <RippleOverlay />
        </Suspense>
      )}
      <Header />
      <main id="main-content">
        <Hero
          heroVisualRef={heroVisualRef}
          prefersReducedMotion={prefersReducedMotion}
          isCoarsePointer={isCoarsePointer}
        />
        <Story />
        <Features />
        <ClientStatus />
        <Pricing />
        <FAQ />
        <Closing />
      </main>
      <Footer />
    </div>
  );
}
