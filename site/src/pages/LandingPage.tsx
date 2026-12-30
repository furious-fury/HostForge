import { Head } from "vite-react-ssg";

import { DeploySteps } from "../components/DeploySteps";
import { FaqSection } from "../components/FaqSection";
import { Features } from "../components/Features";
import { FinalCtaSection } from "../components/FinalCtaSection";
import { Footer } from "../components/Footer";
import { Hero } from "../components/Hero";
import { InstallSection } from "../components/InstallSection";
import { SiteHeader } from "../components/SiteHeader";
import { Stacks } from "../components/Stacks";
import {
  DEFAULT_KEYWORDS,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_URL,
  TWITTER_HANDLE,
  absoluteUrl,
  ogImageUrl,
} from "../lib/seo";

const TITLE = "HostForge: ship from GitHub to your server";

const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: `${SITE_URL}/`,
      name: SITE_NAME,
      description: SITE_DESCRIPTION,
      inLanguage: "en-US",
    },
    {
      "@type": "SoftwareApplication",
      name: SITE_NAME,
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Linux",
      description: SITE_DESCRIPTION,
      url: `${SITE_URL}/`,
      image: ogImageUrl(),
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
      },
    },
  ],
};

export function LandingPage() {
  const canonical = `${SITE_URL}/`;
  const ogImage = ogImageUrl();

  return (
    <>
      <Head>
        <title>{TITLE}</title>
        <meta name="description" content={SITE_DESCRIPTION} />
        <meta name="keywords" content={DEFAULT_KEYWORDS} />
        <link rel="canonical" href={canonical} />

        <meta property="og:type" content="website" />
        <meta property="og:site_name" content={SITE_NAME} />
        <meta property="og:url" content={canonical} />
        <meta property="og:title" content={TITLE} />
        <meta property="og:description" content={SITE_DESCRIPTION} />
        <meta property="og:image" content={ogImage} />
        <meta property="og:image:width" content={String(OG_IMAGE_WIDTH)} />
        <meta property="og:image:height" content={String(OG_IMAGE_HEIGHT)} />
        <meta property="og:image:alt" content="The HostForge logo and the words: Ship from GitHub to your server." />

        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:site" content={TWITTER_HANDLE} />
        <meta name="twitter:title" content={TITLE} />
        <meta name="twitter:description" content={SITE_DESCRIPTION} />
        <meta name="twitter:image" content={ogImage} />

        <link rel="alternate" type="application/xml" title="Sitemap" href={absoluteUrl("/sitemap.xml")} />
        <script type="application/ld+json">{JSON.stringify(STRUCTURED_DATA)}</script>
      </Head>
      <SiteHeader />
      <main className="overflow-x-clip">
        <Hero />
        <Stacks />
        <DeploySteps />
        <Features />
        <InstallSection />
        <FaqSection />
        <FinalCtaSection />
      </main>
      <Footer />
    </>
  );
}
