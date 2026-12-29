import { BRAND } from '../config/brand.js';

export const PRICING = {
  amount: 499,
  currency: 'INR',
  period: 'month',
};

export const LANDING_CONTENT = {
  navigation: {
    ariaLabel: 'Main navigation',
    links: [
      { label: 'Features', href: '#features' },
      { label: 'Pricing', href: '#pricing' },
      { label: 'Sample report', href: '#sample-report' },
    ],
    // AUTH_PAGES_DISABLED: temporarily hide standalone Login link
    // login: 'Log in',
    start: 'Start free',
  },
  hero: {
    eyebrow: 'Made for freelancers and small agencies',
    headlineLines: ['Know before your client', 'calls.'],
    accentWord: 'calls.',
    description: `${BRAND.name} watches every client website and API. When something breaks, it tells you what happened and what to check first.`,
    primaryAction: 'Add your first client',
    secondaryAction: 'See a sample report',
    note: 'Alerts on Telegram and your dashboard. Set up in about two minutes.',
    clientCard: {
      name: 'Patel Dental',
      status: 'Up',
      responseTime: 212,
      responseSuffix: ' ms',
      responseAccessible: '212 milliseconds',
      ariaLabel: 'Patel Dental monitor sample',
    },
  },
  story: {
    ariaLabel: 'Client outage story',
    headingLines: ['Quiet when all is well.', "Loud when it isn't."],
    accentWord: 'Loud',
    calmTitle: 'Nine clients. Nine calm ponds.',
    downTitle: 'Then one of them goes dark.',
    clients: [
      'Patel Dental',
      'Northstar Studio',
      'Juniper Market',
      'Goodwell Clinic',
      'Morrow Design',
      'Fieldnote Goods',
      'Brightline Legal',
      'Common Table',
      'Cedar House',
    ],
    upLabel: 'Up',
    downLabel: 'Down',
    alertLabel: 'Incident alert',
    alert: `${BRAND.name}: Patel Dental is down. The server did not answer within 10 seconds. Likely cause: hosting or DNS. First step: open your hosting panel and check the server status.`,
    recoveredPrefix: 'Back up after ',
    recoveredMinutes: 4,
    recoveredSuffix: ' minutes.',
  },
  features: {
    headingLines: ['Everything you need', 'to watch every client.'],
    accentWord: 'client.',
    cards: [
      {
        title: 'Alerts that explain themselves.',
        description: 'No raw status codes. Every alert says what broke, the likely cause and what to check first.',
        visual: { kind: 'alert', label: 'Likely cause', value: 'Hosting or DNS' },
      },
      {
        title: 'It checks what a visitor sees.',
        description: 'A page can return 200 and still be broken. Watch for a keyword or a field in your API response and get told the moment it disappears.',
        visual: { kind: 'keyword', label: 'Page check', value: 'appointment confirmed', highlight: 'appointment' },
      },
      {
        title: 'Certificates that never sneak up.',
        description: 'SSL expiry warnings at 30, 14, 7 and 1 days before expiry, so the padlock never turns into a warning.',
        visual: { kind: 'certificate', days: 7, label: 'days left' },
      },
      {
        title: 'A status page for every client.',
        description: 'One link, in their accent colour, with 90 days of history. They stop asking you whether the site is up.',
        visual: { kind: 'uptime', days: 90, label: '90-day uptime' },
      },
      {
        title: 'Reports that write themselves.',
        description: 'Review monthly uptime and incidents for each client with your workspace name on it. Automated email delivery is coming soon.',
        visual: { kind: 'report', client: 'Patel Dental', label: 'Monthly report' },
      },
    ],
  },
  clientStatus: {
    headingLines: ['What your client sees.'],
    accentWord: 'client',
    title: 'Patel Dental',
    banner: 'All systems operational',
    historyDays: 90,
    historyLabel: '90-day uptime history',
    barLabel: 'Uptime on day',
    historyMetricSuffix: '-day uptime',
    brandLabel: `${BRAND.name} status`,
    description: `${BRAND.name} gives each client a clear, read-only view of their service health.`,
    openExample: 'Open a live example',
    websiteLabel: 'Patient website',
    websiteUrl: 'pateldental.example',
    daysAgo: '90 days ago',
    today: 'Today',
  },
  pricing: {
    headingLines: ['One price.', 'Every client.'],
    accentWord: 'Every',
    mainText: 'Free during early access',
    subText: "₹499/month later. We'll tell you before anything is charged.",
    includedHeading: 'Available now',
    included: [
      'Website and API checks',
      'SSL certificate checks',
      'Telegram and dashboard alerts',
      'A status page for each client',
      'Monthly client reports',
    ],
    comingSoonHeading: 'Coming soon',
    comingSoon: [
      'Email, Slack and webhook alerts',
    ],
    action: 'Get early access',
    note: 'Up to 100 monitors per workspace.',
  },
  faq: {
    headingLines: ['A few questions,', 'answered.'],
    accentWord: 'answered.',
    items: [
      {
        question: "Will it slow down my clients' sites?",
        answer: 'No. A check is one ordinary request, like a visitor makes.',
      },
      {
        question: 'Do my clients need an account?',
        answer: 'No. They get a read-only status page link.',
      },
      {
        question: "Is it safe to monitor sites I don't own?",
        answer: 'We only make normal requests, never to private addresses, and any token you add is stored encrypted.',
      },
    ],
  },
  closing: {
    headingLines: ['Hear it from Downhint,', 'not from your client.'],
    accentWord: 'not from your client.',
    description: 'Alerts on Telegram and your dashboard. Set up in about two minutes.',
    action: 'Add your first client',
  },
  footer: {
    navAriaLabel: 'Footer navigation',
    links: [
      { label: 'Features', href: '#features' },
      { label: 'Pricing', href: '#pricing' },
      // AUTH_PAGES_DISABLED: temporarily hide standalone Login link
      // { label: 'Log in', href: '/login' },
      { label: 'Privacy', href: '/privacy' },
      { label: 'Terms', href: '/terms' },
    ],
    brandLine: `${BRAND.name} at ${BRAND.domain}`,
  },
};
