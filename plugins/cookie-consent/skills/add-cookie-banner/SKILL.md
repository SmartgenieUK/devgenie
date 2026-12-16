---
name: add-cookie-banner
description: Add the SmartGenie Cookie Consent banner to the website in this project, then confirm it is live. Use when the developer asks to add a cookie banner, cookie consent, GDPR or CCPA consent to their site, or to install SmartGenie Cookie Consent.
---

<!-- Wording SIGNED OFF by the owner, 16 Dec 2026 (BRIEF-349 D3). -->

# Add the SmartGenie Cookie Consent banner

The SmartGenie Cookie Consent server gives the install change and checks it. You make the change in this project's
own files, because the server never edits a website.

1. **Find the site.** Call `list_sites`. If the developer has more than one site, ask which one this project is. If
   they have none, tell them to get a free site ID at https://www.smartgenie.co.uk/smartconsent ("Install free"),
   then sign in again and start over.
2. **Get the install change.** Call `get_install` with that site ID and the project's platform (Next.js, React,
   plain HTML, WordPress and others), worked out from the project's files. Use its snippet exactly as given: do not
   retype the site ID or change the script address.
3. **Edit the project.** Put the snippet where the steps say, as early as possible in the page head, on every page.
   Show the developer the change before saving it. Do not remove another cookie banner without asking: two banners
   confuse visitors, so point it out and let them choose.
4. **Deploy.** Ask the developer to publish the site. Wait until they say it is live.
5. **Check it.** Call `check_install`. If it answers with a check ID, call `check_install` again with that ID until
   it gives a result. "Found" means the script and site ID are on the home page. "Could not check" does not mean the
   banner is missing: say so, and suggest checking again once the site answers. "Not found" usually means the
   change is not deployed yet.

Then tell the developer what was added and where, and that the banner's look and wording can be changed from here
(get_banner_settings, update_banner) or on their account page.

Some features (your logo, banners by country, monthly monitoring, hosted policy pages) come with Pro. If the developer
asks for one on a Free site, say it is a Pro feature and that they can upgrade on their account page at
https://www.smartgenie.co.uk/smartconsent/account.
