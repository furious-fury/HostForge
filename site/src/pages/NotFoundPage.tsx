import { Link } from "react-router-dom";
import { Head } from "vite-react-ssg";

import { SiteHeader } from "../components/SiteHeader";
import { heading, mainButton, page } from "../lib/ui";

export function NotFoundPage() {
  return (
    <>
      <Head>
        <title>Page not found · HostForge</title>
        <meta name="robots" content="noindex,follow" />
      </Head>
      <SiteHeader />
      <main className={`${page} py-20 text-center`}>
        <h1 className={heading}>This page is not here.</h1>
        <p className="mb-7 mt-3 text-lg text-muted">The address is wrong, or the page moved.</p>
        <Link to="/" className={mainButton}>
          Go to the first page
        </Link>
      </main>
    </>
  );
}
