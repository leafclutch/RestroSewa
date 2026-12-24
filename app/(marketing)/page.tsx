import type { Metadata } from "next";
import { getImageProps, type StaticImageData } from "next/image";
import Link from "next/link";
import { Check, Minus, Phone } from "lucide-react";
import { PlatformLogo, PlatformWordmark, PoweredBy } from "@/components/branding/platform-logo";
import { RestaurantLogo } from "@/components/branding/restaurant-logo";
import { getLiveCustomers, type LiveCustomer } from "@/lib/marketing/customers";
import { COMPARISON, CONTACT, FAQ, OFFER, PLANS, SITE_URL, THEME_KEY, formatRs, DEMO_ENQUIRY, TRIAL, planEnquiry, whatsappLink, type Plan } from "./_content";
import st from "./landing.module.css";
import { MobileMenu } from "./_components/mobile-menu";
import { ThemeToggle } from "./_components/theme-toggle";
// Captures of the real app in both of its themes, filled with sample data. The `-phone` ones are the
// app at phone width, shown to phone visitors in place of a shrunken desktop.
import orderDark from "./_shots/order.webp";
import orderLight from "./_shots/order-light.webp";
import orderPhoneDark from "./_shots/order-phone.webp";
import orderPhoneLight from "./_shots/order-phone-light.webp";
import guestDark from "./_shots/guest.webp";
import guestLight from "./_shots/guest-light.webp";
import queueDark from "./_shots/queue.webp";
import queueLight from "./_shots/queue-light.webp";
import queuePhoneDark from "./_shots/queue-phone.webp";
import queuePhoneLight from "./_shots/queue-phone-light.webp";
import roomsDark from "./_shots/rooms.webp";
import roomsLight from "./_shots/rooms-light.webp";
import roomsPhoneDark from "./_shots/rooms-phone.webp";
import roomsPhoneLight from "./_shots/rooms-phone-light.webp";
import salesDark from "./_shots/sales.webp";
import salesLight from "./_shots/sales-light.webp";
import salesPhoneDark from "./_shots/sales-phone.webp";
import salesPhoneLight from "./_shots/sales-phone-light.webp";

// Static, re-rendered at most hourly — so the customer list picks up new paying restaurants
// without a database round-trip on every visit.
export const revalidate = 3600;

const firstYearPrice = (p: Plan) => (OFFER ? p.offerPrice : p.listPrice);
const MAX_SAVING = Math.max(...PLANS.map((p) => p.listPrice - p.offerPrice));

/* ------------------------------------------------------------------------------------------------
 * SEO
 * The root layout marks the whole app `noindex` (dashboards are private). The landing page is the
 * one public, indexable surface, so it overrides robots here and carries its own canonical, OG and
 * structured data.
 * ---------------------------------------------------------------------------------------------- */

const TITLE = "HRestroSewa — Restaurant & Hotel Management Software in Nepal";
const DESCRIPTION =
  "All-in-one restaurant POS and hotel management software for Nepal. Table orders, KOT, QR menu, billing, rooms, stock, staff & reports. Basic from Rs. 12,000/year, Pro from Rs. 15,000/year. 7-day free trial.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "restaurant management software Nepal",
    "restaurant POS Nepal",
    "hotel management software Nepal",
    "KOT software",
    "QR menu Nepal",
    "restaurant billing software",
    "lodge management system",
    "café POS",
    "HRestroSewa",
  ],
  alternates: { canonical: "/" },
  robots: { index: true, follow: true },
  openGraph: {
    type: "website",
    url: "/",
    siteName: "HRestroSewa",
    title: TITLE,
    description: DESCRIPTION,
    locale: "en_NP",
    images: [{ url: "/hrestrosewa-logo.png", width: 1024, height: 1024, alt: "HRestroSewa" }],
  },
  twitter: {
    card: "summary",
    title: TITLE,
    description: DESCRIPTION,
    images: ["/hrestrosewa-logo.png"],
  },
};

function StructuredData() {
  const data = [
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "HRestroSewa",
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web, Android, iOS, Windows, macOS",
      description: DESCRIPTION,
      url: SITE_URL,
      offers: PLANS.map((p) => ({
        "@type": "Offer",
        name: `${p.name} plan (first year)`,
        price: firstYearPrice(p),
        priceCurrency: "NPR",
        description: `${p.bestFor}. Renews at ${formatRs(p.renewalPrice)} per year.`,
      })),
      publisher: { "@type": "Organization", name: "Leafclutch Technologies Pvt. Ltd." },
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: FAQ.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    },
  ];
  return (
    <script
      type="application/ld+json"
      // JSON.stringify output contains no `</script>`: all values are our own constants.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  );
}

/* ------------------------------------------------------------------------------------------------
 * Content
 * ---------------------------------------------------------------------------------------------- */

const NAV = [
  { href: "#orders", label: "Orders" },
  { href: "#guests", label: "QR menu" },
  { href: "#hotels", label: "Hotels" },
  { href: "#reports", label: "Reports" },
  { href: "#pricing", label: "Prices" },
];

const ORDER_POINTS = [
  { title: "Sorted by station", body: "Food goes to the kitchen, drinks to the bar. Staff you assign to a station see only its orders." },
  { title: "KOT and BOT on paper", body: "Print from the counter, or have tickets print by themselves. Automatic printing is available on request." },
  { title: "Alerts on every phone", body: "Staff hear about new orders, waiter calls and bill requests, even with the app closed." },
];

const OFFICE = [
  { title: "Stock and purchases", body: "What you bought, what is left, and what you owe each vendor." },
  { title: "Expenses", body: "Rent, fuel and every other cost, in one ledger with your sales." },
  { title: "Attendance and salary", body: "Days worked, advances, deductions and what each person is due." },
  { title: "Customer credit", body: "Every udharo account, with what was paid and what remains." },
  { title: "Staff access", body: "Each person signs in with a PIN and sees only what you allow." },
  { title: "Any device", body: "Installs on Android, iPhone, tablet and PC from the browser." },
];

/* ------------------------------------------------------------------------------------------------
 * Page
 * ---------------------------------------------------------------------------------------------- */

export default async function LandingPage() {
  const customers = await getLiveCustomers();
  return (
    // The script below may set data-theme before React hydrates, hence suppressHydrationWarning.
    <div className={st.root} data-landing-root suppressHydrationWarning>
      {/* Apply a remembered light choice before first paint. */}
      <script
        dangerouslySetInnerHTML={{
          __html: `(function(){try{if(localStorage.getItem("${THEME_KEY}")==="light")document.currentScript.parentElement.setAttribute("data-theme","light")}catch(e){}})();`,
        }}
      />
      <StructuredData />
      <Header />
      <main>
        <Hero />
        <Customers customers={customers} />
        <Orders />
        <Guests />
        <Hotels />
        <Reports />
        <Pricing />
        <Faq />
        <Contact />
      </main>
      <Footer />
      <PhoneDock />
    </div>
  );
}

/** WhatsApp's glyph — used only on the link that opens a WhatsApp chat. */
function WhatsAppGlyph({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M17.47 14.38c-.3-.15-1.75-.86-2.02-.96-.27-.1-.47-.15-.67.15-.2.3-.77.96-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.38-1.47-.88-.79-1.47-1.76-1.65-2.06-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.61-.92-2.2-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.08.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.22 1.36.19 1.87.12.57-.09 1.75-.72 2-1.41.25-.7.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35M12.05 21.5h-.01a9.4 9.4 0 0 1-4.79-1.31l-.34-.2-3.56.93.95-3.47-.22-.36a9.4 9.4 0 0 1-1.44-5.01c0-5.2 4.23-9.43 9.43-9.43 2.52 0 4.89.98 6.67 2.77a9.36 9.36 0 0 1 2.76 6.67c0 5.2-4.24 9.43-9.44 9.43m8.03-17.46A11.3 11.3 0 0 0 12.05.72C5.79.72.7 5.8.7 12.07c0 2 .52 3.95 1.52 5.67L.6 23.6l6-1.57a11.3 11.3 0 0 0 5.43 1.38h.01c6.26 0 11.35-5.09 11.35-11.35 0-3.03-1.18-5.88-3.32-8.02" />
    </svg>
  );
}

type Capture = { dark: StaticImageData; light: StaticImageData };
type ShotProps = Capture & { alt: string; sizes: string; phone?: Capture; eager?: boolean };

/** One screen, captured in both themes; CSS shows the one that matches the page. The hidden one is
 * lazy, so it is only downloaded if the visitor switches. Phones get their own capture through
 * <picture>, so they never download the desktop one. */
function Shot({ dark, light, alt, sizes, phone, eager }: ShotProps) {
  return (
    <>
      <ThemedShot src={dark} phone={phone?.dark} alt={alt} sizes={sizes} eager={eager} className={st.onDark} />
      <ThemedShot src={light} phone={phone?.light} alt={alt} sizes={sizes} className={st.onLight} />
    </>
  );
}

function ThemedShot({ src, phone, alt, sizes, eager, className }: { src: StaticImageData; phone?: StaticImageData; alt: string; sizes: string; eager?: boolean; className: string }) {
  const { props } = getImageProps({ src, alt, sizes, loading: eager ? "eager" : "lazy", fetchPriority: eager ? "high" : undefined });
  const small = phone && getImageProps({ src: phone, alt, sizes: "92vw" }).props;
  return (
    <picture className={className}>
      {small && <source media="(max-width: 700px)" srcSet={small.srcSet} sizes={small.sizes} width={small.width} height={small.height} />}
      {/* eslint-disable-next-line jsx-a11y/alt-text -- alt is in props */}
      <img {...props} />
    </picture>
  );
}

function DemoButton() {
  return (
    <a href={whatsappLink(DEMO_ENQUIRY)} target="_blank" rel="noopener noreferrer" className={`${st.btn} ${st.btnGreen}`}>
      <WhatsAppGlyph className="size-[18px]" /> Book a free demo
    </a>
  );
}

/** Phones only: the two ways to reach us, within thumb reach once the hero buttons scroll away. */
function PhoneDock() {
  return (
    <div className={st.dock}>
      <DemoButton />
      <a href={CONTACT.phoneHref} aria-label={`Call ${CONTACT.phoneDisplay}`} className={`${st.btn} ${st.btnQuiet}`}>
        <Phone size={20} strokeWidth={1.75} aria-hidden />
      </a>
    </div>
  );
}

function Header() {
  return (
    <header className={st.header}>
      <nav aria-label="Main" className={`${st.wrap} ${st.nav}`}>
        <Link href="/" className="flex items-center gap-2.5" aria-label="HRestroSewa home">
          <PlatformLogo size={32} priority />
          <PlatformWordmark size={19} accent="var(--accent)" className={st.wordmark} />
        </Link>
        <ul className={st.navLinks}>
          {NAV.map((n) => (
            <li key={n.href}>
              <a href={n.href}>{n.label}</a>
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-2">
          <Link href="/login" className={st.signIn}>
            Sign in
          </Link>
          <ThemeToggle className={st.iconBtn} sunClass={st.onDark} moonClass={st.onLight} />
          <MobileMenu links={NAV} />
        </div>
      </nav>
    </header>
  );
}

function Hero() {
  return (
    <section className={st.hero}>
      <div className={`${st.wrap} ${st.heroText}`}>
        <h1>Run your restaurant and hotel from one screen</h1>
        <p>
          Restaurant POS and hotel management software, made in Nepal. Orders, KOT, billing, rooms, stock and staff work
          as one.
        </p>
        <div className={st.actions}>
          <DemoButton />
          <a href="#pricing" className={`${st.btn} ${st.btnQuiet}`}>
            See prices
          </a>
        </div>
        <p className={st.heroNote}>
          {TRIAL}
          {OFFER && `, and ${formatRs(MAX_SAVING)} off your first year with the ${OFFER.name}`}
        </p>
      </div>

      <div className={st.stage}>
        <div className={st.laptop}>
          <Shot
            dark={orderDark}
            light={orderLight}
            alt="HRestroSewa order screen showing Table 4's order and running bill"
            eager
            phone={{ dark: orderPhoneDark, light: orderPhoneLight }}
            sizes="(max-width: 1240px) 92vw, 1140px"
          />
        </div>
        <div className={`${st.phone} ${st.heroPhone}`}>
          <Shot dark={guestDark} light={guestLight} alt="The guest's QR menu on a phone" eager sizes="250px" />
        </div>
      </div>
    </section>
  );
}

/**
 * Paying customers, drifting past in an endless loop. Free (test) accounts never appear.
 * The list is repeated until it is wide enough to fill the row, then doubled so the loop has no
 * seam. Only the first pass is announced to screen readers and shown when motion is off.
 */
function Customers({ customers }: { customers: LiveCustomer[] }) {
  if (customers.length === 0) return null;
  const shown = customers.slice(0, 20);
  const half = Array.from({ length: Math.ceil(12 / shown.length) }, () => shown).flat();
  return (
    <section aria-labelledby="customers-title" className={`${st.wrap} ${st.customers}`}>
      <h2 id="customers-title">In service at</h2>
      <div className={st.loop}>
        <ul style={{ animationDuration: `${half.length * 4}s` }}>
          {[...half, ...half].map((c, i) => (
            <li key={i} aria-hidden={i >= shown.length || undefined}>
              <RestaurantLogo name={c.name} logoUrl={c.logoUrl} size={36} />
              {c.name}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Orders() {
  return (
    <section id="orders" aria-labelledby="orders-title" className={st.section}>
      <div className={st.wrap}>
        <div className={st.intro}>
          <h2 id="orders-title">The kitchen knows before the waiter turns around</h2>
          <p>An order taken on any phone reaches the kitchen, the bar and the counter in the same moment.</p>
        </div>
        <div className={`${st.shot} ${st.amber}`}>
          <Shot dark={queueDark} light={queueLight} phone={{ dark: queuePhoneDark, light: queuePhoneLight }} alt="Live order queue with tables waiting for their food and drinks" sizes="(max-width: 1240px) 94vw, 1180px" />
        </div>
        <dl className={st.points}>
          {ORDER_POINTS.map((p) => (
            <div key={p.title}>
              <dt>{p.title}</dt>
              <dd>{p.body}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function Guests() {
  return (
    <section id="guests" aria-labelledby="guests-title" className={st.section}>
      <div className={`${st.wrap} ${st.guestGrid}`}>
        <div className={st.guestStage}>
          <div className={st.phone}>
            <Shot dark={guestDark} light={guestLight} alt="QR menu showing momo dishes with prices and an Add button" sizes="340px" />
          </div>
        </div>
        <div className={st.intro}>
          <h2 id="guests-title">Your menu, already in their hand</h2>
          <p>
            Guests scan the code on the table and the menu opens in their browser. They order, call a waiter or ask for the
            bill without installing anything.
          </p>
          <p>Staff get each order, waiter call and bill request as a notification, and can approve a new table right from it.</p>
        </div>
      </div>
    </section>
  );
}

function Hotels() {
  return (
    <section id="hotels" aria-labelledby="hotels-title" className={st.section}>
      <div className={st.wrap}>
        <div className={`${st.intro} ${st.introSplit}`}>
          <h2 id="hotels-title">Rooms and restaurant, one bill at checkout</h2>
          <p>
            See who is in, how long they have stayed and what they owe. Dinner at a table can move onto the guest&apos;s
            room, and room service orders land there on their own. Part of the Pro plan.
          </p>
        </div>
        <div className={`${st.shot} ${st.teal}`}>
          <Shot dark={roomsDark} light={roomsLight} phone={{ dark: roomsPhoneDark, light: roomsPhoneLight }} alt="Rooms overview with guests, nights stayed and current bills" sizes="(max-width: 1240px) 94vw, 1180px" />
        </div>
      </div>
    </section>
  );
}

function Reports() {
  return (
    <section id="reports" aria-labelledby="reports-title" className={st.section}>
      <div className={st.wrap}>
        <div className={st.reportGrid}>
          <div className={st.intro}>
            <h2 id="reports-title">Know the day before you lock the door</h2>
            <p>
              Sales, cash, online and credit are added up as each bill closes. A summary reaches your inbox every day,
              wherever you are.
            </p>
          </div>
          <div className={`${st.shot} ${st.green} ${st.reportShot}`}>
            <Shot dark={salesDark} light={salesLight} phone={{ dark: salesPhoneDark, light: salesPhoneLight }} alt="Sales report for today with totals and payment methods" sizes="1000px" />
          </div>
        </div>
        <dl className={`${st.points} ${st.office}`}>
          {OFFICE.map((p) => (
            <div key={p.title}>
              <dt>{p.title}</dt>
              <dd>{p.body}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function Pricing() {
  return (
    <section id="pricing" aria-labelledby="pricing-title" className={st.section}>
      <div className={st.wrap}>
        <div className={st.intro}>
          <h2 id="pricing-title">Two plans, paid once a year</h2>
          <p>Setup, training and a {TRIAL} come with both. After the first year you pay a lower renewal price.</p>
        </div>
        <div className={st.plans}>
          {PLANS.map((p) => (
            <article key={p.id} className={p.featured ? st.planPro : undefined}>
              <h3>{p.name}</h3>
              <p className={st.planFor}>{p.bestFor}</p>
              <p className={st.price}>{formatRs(firstYearPrice(p))}</p>
              <p className={st.terms}>
                first year
                {OFFER && (
                  <>
                    , was <s>{formatRs(p.listPrice)}</s>
                  </>
                )}
                <br />
                then {formatRs(p.renewalPrice)} a year
              </p>
              <a
                href={whatsappLink(planEnquiry(p))}
                target="_blank"
                rel="noopener noreferrer"
                className={`${st.btn} ${p.featured ? st.btnGreen : st.btnQuiet}`}
              >
                Get {p.name}
              </a>
            </article>
          ))}
        </div>

        <table className={st.compare}>
          <caption className="sr-only">What each plan includes</caption>
          <thead>
            <tr>
              <th scope="col">What you get</th>
              <th scope="col">Basic</th>
              <th scope="col">Pro</th>
            </tr>
          </thead>
          <tbody>
            {COMPARISON.map((row) => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                <CompareCell v={row.basic} />
                <CompareCell v={row.pro} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function CompareCell({ v }: { v: string | boolean }) {
  if (typeof v === "string") return <td>{v}</td>;
  const Icon = v ? Check : Minus;
  return (
    <td>
      <Icon className={v ? st.yes : st.no} size={18} strokeWidth={1.75} aria-hidden />
      <span className="sr-only">{v ? "Included" : "Not included"}</span>
    </td>
  );
}

function Faq() {
  return (
    <section id="faq" aria-labelledby="faq-title" className={st.section}>
      <div className={`${st.wrap} ${st.faqGrid}`}>
        <h2 id="faq-title">Before you decide</h2>
        <div>
          {FAQ.map((f) => (
            <details key={f.q} className={st.faq}>
              <summary>
                <h3>{f.q}</h3>
                <span aria-hidden>+</span>
              </summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function Contact() {
  return (
    <section id="contact" aria-labelledby="contact-title" className={st.contact}>
      <div className={st.wrap}>
        <h2 id="contact-title">See it running in your own place</h2>
        <p>
          We load your menu, tables and rooms, train your team, and leave it with you for a week. You decide after that.
        </p>
        <div className={st.actions}>
          <DemoButton />
          <a href={CONTACT.phoneHref} className={`${st.btn} ${st.btnQuiet}`}>
            Call {CONTACT.phoneDisplay}
          </a>
        </div>
        <a href={`mailto:${CONTACT.email}`} className={st.email}>
          {CONTACT.email}
        </a>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className={`${st.wrap} ${st.footer}`}>
      <p>&copy; {new Date().getFullYear()} HRestroSewa</p>
      <nav aria-label="Footer">
        {NAV.map((n) => (
          <a key={n.href} href={n.href}>
            {n.label}
          </a>
        ))}
        <a href="#faq">Questions</a>
        <Link href="/login">Sign in</Link>
      </nav>
      <PoweredBy height={18} tone="light" />
    </footer>
  );
}
