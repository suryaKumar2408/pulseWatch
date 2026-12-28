import { useEffect } from "react";
import { Link } from "react-router-dom";

const CONTACT = "suryashukla2408@gmail.com";
const UPDATED = "28 December 2026";

const privacy = [
  ["Who we are", ["Downhint is a website uptime monitoring service for agencies and developers, operated from India. This policy explains what we collect, why, and what you can do about it."]],
  ["What we collect", [[
    "Account details from Google sign-in: your name, email address and profile picture. We never receive your Google password.",
    "What you add: client names, website or API addresses, and monitor settings.",
    "Monitoring results: status codes, response times, errors and incident history.",
    "Telegram chat ID, if you connect Telegram alerts.",
    "Usage analytics through Umami, such as pages visited and buttons clicked.",
    "Technical data such as IP address and browser type, which our servers and hosting providers may log.",
  ]]],
  ["How we use it", ["We use this data to sign you in, run checks, record incidents, send alerts, show reports and status pages, keep the service secure and improve it. We do not sell your data or use it for advertising."]],
  ["Services we rely on", ["We use Google (sign-in), Microsoft Azure, Neon (database) and Vercel (hosting), Telegram (alerts) and Umami (analytics). Each receives only what it needs to do its job, and some may process data outside India."]],
  ["Status pages", ["If you share a client status page, anyone with its link can see the information on it. Check what it shows before sharing."]],
  ["Cookies and browser storage", ["We use cookies or browser storage to keep you signed in and remember basic preferences."]],
  ["Keeping and deleting data", ["We keep your data while your account is active. Email us to delete your account and we will remove your data within 30 days, unless the law requires us to keep some of it. Copies in backups or logs may take longer to expire."]],
  ["Your choices and rights", ["You can ask to see, correct or delete your personal data, or withdraw consent. Withdrawing consent may mean we can no longer provide the service. Send requests or complaints to the address below."]],
  ["Security", ["We use reasonable measures to protect your data, but no online service can promise complete security."]],
  ["Children", ["Downhint is not meant for anyone under 18."]],
  ["Changes", ["If we change this policy, we will update the date on this page and tell account holders about significant changes."]],
];

const terms = [
  ["Agreement", ["By using Downhint you agree to these terms. If you use it for a company or agency, you confirm you are allowed to accept them on its behalf. You must be at least 18."]],
  ["The service", ["Downhint checks the addresses you add, records incidents, sends alerts and provides status information. It is an early-stage product, so features may change, be added or be removed. Features marked as coming soon are not available yet."]],
  ["Your account", ["You are responsible for activity on your account and for keeping your Google account secure."]],
  ["Acceptable use", ["Only monitor websites and APIs that you own or have permission to monitor. You must not:", [
    "use Downhint to attack, overload, probe or scan any system;",
    "try to reach private networks or other users’ data;",
    "break the law or infringe anyone’s rights;",
    "resell the service without our written permission.",
  ]]],
  ["Alerts and accuracy", ["Checks run at intervals, so short outages can be missed. Alerts may be late, wrong or not delivered, including because of Telegram, network or hosting problems. Hints about causes are suggestions, not a diagnosis. Do not rely on Downhint where a missed alert could cause serious harm."]],
  ["Price", ["Downhint does not currently take payments. If we start charging, we will show the price and terms first, and you will not be charged without agreeing."]],
  ["Your content", ["The data you add remains yours. You allow us to store and process it to run the service."]],
  ["Suspension and ending", ["You can stop using Downhint at any time. We may suspend accounts that break these terms or put the service or others at risk."]],
  ["Disclaimer and liability", ["The service is provided “as is”, without any guarantee of uptime or fitness for a particular purpose. As far as the law allows, we are not liable for indirect losses or lost profit, business or data, and our total liability is limited to what you paid us in the previous 12 months."]],
  ["Law and changes", ["Indian law applies to these terms. We may update them and will change the date above; continuing to use Downhint means you accept the new version."]],
];

const css = `
.legal{min-height:100vh;background:#e8e4d4;color:#08120f;padding:48px 20px 80px;line-height:1.7}
.legal main{max-width:680px;margin:0 auto}
.legal a{color:#046c74}
.legal h1{font-family:Georgia,serif;font-weight:500;font-size:2.6rem;line-height:1.15;margin:40px 0 4px}
.legal h2{font-family:Georgia,serif;font-weight:500;font-size:1.35rem;margin:36px 0 8px}
.legal ul{list-style:disc;padding-left:22px}
`;

function Page({ title, sections }) {
  useEffect(() => {
    window.scrollTo(0, 0);
    const prevTitle = document.title;
    document.title = `${title} | Downhint`;
    return () => {
      document.title = prevTitle;
    };
  }, [title]);

  return (
    <div className="legal">
      <style>{css}</style>
      <main>
        <Link to="/">Back to Downhint</Link>
        <h1>{title}</h1>
        <p>Last updated: {UPDATED}</p>
        {sections.map(([heading, blocks]) => (
          <section key={heading}>
            <h2>{heading}</h2>
            {blocks.map((b, i) =>
              Array.isArray(b) ? (
                <ul key={i}>{b.map((item) => <li key={item}>{item}</li>)}</ul>
              ) : (
                <p key={i}>{b}</p>
              )
            )}
          </section>
        ))}
        <h2>Contact</h2>
        <p>
          Questions, requests or complaints:{" "}
          <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
        </p>
      </main>
    </div>
  );
}

export const Privacy = () => <Page sections={privacy} title="Privacy Policy" />;
export const Terms = () => <Page sections={terms} title="Terms of Service" />;
