/**
 * 4.0 Help & guide: the key tasks, in English and Persian (written, not machine translated). Sections with a
 * `video` play a short screen recording from /help (made by scripts/record-help.mjs, in the matching language).
 * `tab` opens the place in the admin. The full guide is docs/GUIDE.md (docs/GUIDE.fa.md in Persian).
 */
export type HelpLang = "en" | "fa";
export interface HelpSection {
  id: string;
  icon: "board" | "edit" | "sync" | "paint" | "image" | "calendar" | "star" | "mail" | "gift" | "trend" | "globe" | "refresh" | "shield-ok";
  tab?: string;
  video?: string;
  title: string;
  intro: string;
  steps: string[];
  tips?: string[];
}

const EN: HelpSection[] = [
  {
    id: "templates", icon: "board", tab: "pages", video: "templates",
    title: "Start from a template",
    intro: "A complete site to start from: design, menu and pages, made for a kind of business. Nothing is public until you publish.",
    steps: [
      "Open Pages and click Site templates.",
      "Pick a kind of business, then Preview: look at each page, on a computer and on a phone.",
      "Click Use this template, then Install as drafts. With AI set up, it can also write the words for your business.",
      "A bar at the top of Pages says the template is installed as a draft. Review it in the editor, then click Publish the site.",
    ],
    tips: ["Changed your mind? Discard puts every page back as it was. Your own pages are never deleted: replaced ones keep their previous version in their history."],
  },
  {
    id: "editing", icon: "edit", tab: "pages", video: "edit",
    title: "Edit a page and publish",
    intro: "Every page is made of blocks. The editor shows the page as visitors see it, with the site's header and footer.",
    steps: [
      "Open Pages and click a page. Structure (left) lists the blocks, the canvas (middle) is the page, Properties (right) is the selected block.",
      "Click any text on the canvas and type. Esc undoes the change you are typing.",
      "Add a block with + in Structure. Drag blocks to reorder them, or use the toolbar on the canvas.",
      "Check the page at computer, tablet and phone width with the buttons above the canvas. Style can differ per device.",
      "Your changes are saved as a draft as you go. Click Publish when they are ready. The page's history can bring back any earlier version.",
    ],
    tips: ["Ctrl+Z and Ctrl+Shift+Z undo and redo. Ctrl+K finds any page, setting or action."],
  },
  {
    id: "sections", icon: "sync", tab: "pages",
    title: "Reusable sections",
    intro: "Keep a group of blocks (a banner, a contact strip, opening hours) and use it on many pages.",
    steps: [
      "Select blocks in the editor and choose Save as a section.",
      "On another page, open + then My sections and insert it as A copy (edited on that page only) or Synced.",
      "A synced section is edited once: every page that uses it changes when you publish the section.",
    ],
  },
  {
    id: "design", icon: "paint", tab: "appearance",
    title: "Design: colours, fonts, header",
    intro: "The whole site's look in one place, prepared as a draft.",
    steps: [
      "Open Appearance. Choose a theme from the gallery or change colours, fonts, corners and the header.",
      "Preview the draft on any page. Visitors still see the current design.",
      "Click Publish design. Undo last publish brings the previous design back for everyone.",
    ],
  },
  {
    id: "media", icon: "image", tab: "media",
    title: "Photos and videos",
    intro: "One library for every picture and video on the site.",
    steps: [
      "Open Media and drag files in, or click Upload. Organize them in folders.",
      "Web-sized photos is on by default: large photos are made smaller (WebP) before upload, so pages stay fast.",
      "Write alt text for each photo: it describes the picture to screen readers and to Google.",
    ],
  },
  {
    id: "appointments", icon: "calendar", tab: "booking",
    title: "Appointments",
    intro: "Customers book online, and you see every appointment in one calendar.",
    steps: [
      "Open Appointments › Settings: turn booking on, set your time zone, opening hours, breaks, services, staff and the notice you need.",
      "Add an Appointment booking block to a page. Customers pick a service, a day and a time, and get a confirmation with a link to change or cancel.",
      "In Calendar and List, mark each appointment completed, missed or cancelled.",
      "A deposit can be taken with Stripe for a service (Developer › Payments must be connected).",
    ],
  },
  {
    id: "reviews", icon: "star", tab: "booking", video: "reviews",
    title: "Customer reviews and Google",
    intro: "Only customers with a completed appointment can review you, once. Nothing appears on the site until you approve it.",
    steps: [
      "In Appointments › Reviews, turn on Ask for a review in the thank-you email. Without an email service, use Copy review link in the List and send it yourself.",
      "New reviews wait in Reviews. Approve or Hide them. You never edit a customer's words.",
      "Add a Testimonials block and set Show to Approved customer reviews: approved reviews appear there, marked as verified visits.",
      "In Appointments › Settings › Google Business, add your Place ID: every reviewer is offered your Google review link. With a Places API key, the Google reviews block shows your Google rating and recent reviews, credited to Google.",
    ],
    tips: ["Google does not allow asking only happy customers for reviews, so the Google link is offered to everyone, whatever they wrote."],
  },
  {
    id: "sms", icon: "mail", tab: "booking",
    title: "Text messages (Twilio)",
    intro: "A text when the appointment is confirmed and before it, for customers who ask for it.",
    steps: [
      "Create a Twilio account and a phone number (or a Messaging Service).",
      "In Appointments › Settings › Text messages, paste the Account SID, the Auth Token and the sender, then Connect Twilio.",
      "Send a test message to your own phone, then turn on Offer text messages on the booking form.",
    ],
    tips: ["A customer who replies STOP never gets another message. Twilio charges per message."],
  },
  {
    id: "gift-cards", icon: "gift", tab: "booking", video: "gift-cards",
    title: "Gift cards",
    intro: "Sell gift cards online and spend them at the counter or when booking.",
    steps: [
      "Connect Stripe in Developer › Payments, then add a Gift cards block to a page: choose the amounts, the currency and whether buyers can choose another amount.",
      "The buyer pays on Stripe. The code is emailed (to the person it is for, with a receipt to the buyer) and shown on the page.",
      "At the counter: Appointments › Gift cards › Spend a gift card. Type the customer's code, the amount, then Redeem.",
      "Turn on Accept gift cards in the booking form: a card that covers the deposit pays it, otherwise it is noted on the appointment.",
      "You can also issue a card yourself (sold in cash), add an amount back, void a card or email it again.",
    ],
    tips: ["Cards bought while Stripe is in test mode are marked Test: they are not real money."],
  },
  {
    id: "seo", icon: "trend", tab: "seo",
    title: "Search engines and speed",
    intro: "The technical work is done for you: sitemap, structured data, instant indexing and fast pages.",
    steps: [
      "In SEO, each page gets a score with what to fix. Give every page a title and a description.",
      "Submit /sitemap.xml once in Google Search Console: it updates itself.",
      "Every built-in template is checked with Lighthouse before each release: performance 80+, accessibility, best practices and SEO 95+.",
    ],
  },
  {
    id: "languages", icon: "globe", tab: "site",
    title: "Languages",
    intro: "The site can speak English, French and Persian (right to left, with a Persian calendar for booking).",
    steps: [
      "Choose the site's languages in Site info.",
      "In the editor, switch language at the top: each text has a value per language. AI can translate a page as a draft.",
      "The admin itself has its own language: choose it at the top of the admin.",
    ],
  },
  {
    id: "updates", icon: "refresh", tab: "updates",
    title: "Updates and backups",
    intro: "Install a new version of EdgePress from the admin. Your content, settings and secrets are kept.",
    steps: [
      "Open Updates. When a new version is out, create a Cloudflare token with the permissions shown (valid 24 hours or less) and paste it.",
      "The update is checked against its GitHub attestation, tried at 0 % first, then given to visitors. If anything fails, the current version keeps serving.",
      "Undo the last update puts the previous version back. The token is used once and never stored.",
      "Keep backups: Security › Backup & restore downloads everything, and scheduled backups can run on their own.",
    ],
  },
  {
    id: "security", icon: "shield-ok", tab: "settings",
    title: "Team and security",
    intro: "Give your team only what they need.",
    steps: [
      "In Security, add team members and choose which sections each can open.",
      "Turn on two-factor sign-in for the owner.",
      "The Audit log records every sensitive action: who, what and when.",
    ],
  },
];

const FA: HelpSection[] = [
  {
    id: "templates", icon: "board", tab: "pages", video: "templates",
    title: "شروع با یک قالب",
    intro: "یک سایت کامل برای شروع: طراحی، منو و صفحه‌ها، مخصوص یک نوع کسب‌وکار. تا وقتی منتشر نکنید، هیچ چیز عمومی نمی‌شود.",
    steps: [
      "صفحه‌ها را باز کنید و روی «قالب‌های سایت» بزنید.",
      "نوع کسب‌وکار را انتخاب کنید و «پیش‌نمایش» را بزنید: هر صفحه را روی کامپیوتر و موبایل ببینید.",
      "«استفاده از این قالب» و سپس «نصب به‌صورت پیش‌نویس» را بزنید. اگر هوش مصنوعی تنظیم شده باشد، متن‌ها را هم برای کسب‌وکار شما می‌نویسد.",
      "نواری بالای صفحه‌ها می‌گوید قالب به‌صورت پیش‌نویس نصب شده است. آن را در ویرایشگر بررسی کنید و بعد «انتشار سایت» را بزنید.",
    ],
    tips: ["نظرتان عوض شد؟ «کنار گذاشتن» همه‌ی صفحه‌ها را به حالت قبل برمی‌گرداند. صفحه‌های خودتان هرگز حذف نمی‌شوند: صفحه‌های جایگزین‌شده نسخه‌ی قبلی‌شان را در تاریخچه نگه می‌دارند."],
  },
  {
    id: "editing", icon: "edit", tab: "pages", video: "edit",
    title: "ویرایش صفحه و انتشار",
    intro: "هر صفحه از بلوک‌ها ساخته شده است. ویرایشگر صفحه را همان‌طور که بازدیدکننده می‌بیند نشان می‌دهد، با سربرگ و پاورقی سایت.",
    steps: [
      "صفحه‌ها را باز کنید و روی یک صفحه بزنید. «ساختار» (چپ) فهرست بلوک‌هاست، بوم (وسط) خود صفحه است و «ویژگی‌ها» (راست) بلوک انتخاب‌شده.",
      "روی هر متنی در بوم بزنید و بنویسید. Esc تغییری را که در حال نوشتنش هستید برمی‌گرداند.",
      "با + در «ساختار» بلوک اضافه کنید. بلوک‌ها را بکشید تا ترتیبشان عوض شود، یا از نوار ابزار روی بوم استفاده کنید.",
      "صفحه را در اندازه‌ی کامپیوتر، تبلت و موبایل با دکمه‌های بالای بوم بررسی کنید. ظاهر هر بلوک می‌تواند برای هر دستگاه فرق کند.",
      "تغییرات همان‌طور که کار می‌کنید به‌صورت پیش‌نویس ذخیره می‌شوند. وقتی آماده بود «انتشار» را بزنید. تاریخچه‌ی صفحه هر نسخه‌ی قبلی را برمی‌گرداند.",
    ],
    tips: ["Ctrl+Z و Ctrl+Shift+Z برای برگرداندن و انجام دوباره. Ctrl+K هر صفحه، تنظیم یا کاری را پیدا می‌کند."],
  },
  {
    id: "sections", icon: "sync", tab: "pages",
    title: "بخش‌های تکرارشونده",
    intro: "گروهی از بلوک‌ها (یک بنر، نوار تماس، ساعت کاری) را نگه دارید و در صفحه‌های مختلف استفاده کنید.",
    steps: [
      "در ویرایشگر بلوک‌ها را انتخاب کنید و «ذخیره به‌عنوان بخش» را بزنید.",
      "در صفحه‌ای دیگر، + و سپس «بخش‌های من» را باز کنید و آن را به‌صورت «یک کپی» (فقط در همان صفحه ویرایش می‌شود) یا «همگام» اضافه کنید.",
      "بخش همگام یک بار ویرایش می‌شود: با انتشار آن، همه‌ی صفحه‌هایی که از آن استفاده می‌کنند تغییر می‌کنند.",
    ],
  },
  {
    id: "design", icon: "paint", tab: "appearance",
    title: "طراحی: رنگ، فونت، سربرگ",
    intro: "ظاهر کل سایت در یک جا، به‌صورت پیش‌نویس.",
    steps: [
      "«ظاهر» را باز کنید. از گالری یک پوسته انتخاب کنید یا رنگ‌ها، فونت‌ها، گوشه‌ها و سربرگ را تغییر دهید.",
      "پیش‌نویس را روی هر صفحه‌ای پیش‌نمایش کنید. بازدیدکننده‌ها هنوز طراحی فعلی را می‌بینند.",
      "«انتشار طراحی» را بزنید. «لغو آخرین انتشار» طراحی قبلی را برای همه برمی‌گرداند.",
    ],
  },
  {
    id: "media", icon: "image", tab: "media",
    title: "عکس‌ها و ویدیوها",
    intro: "یک کتابخانه برای همه‌ی تصویرها و ویدیوهای سایت.",
    steps: [
      "«رسانه» را باز کنید و فایل‌ها را بکشید و رها کنید، یا «بارگذاری» را بزنید. آن‌ها را در پوشه‌ها مرتب کنید.",
      "«عکس‌ها در اندازهٔ وب» به‌طور پیش‌فرض روشن است: عکس‌های بزرگ پیش از بارگذاری کوچک‌تر (WebP) می‌شوند تا صفحه‌ها سریع بمانند.",
      "برای هر عکس متن جایگزین بنویسید: تصویر را برای صفحه‌خوان‌ها و گوگل توصیف می‌کند.",
    ],
  },
  {
    id: "appointments", icon: "calendar", tab: "booking",
    title: "نوبت‌دهی",
    intro: "مشتری‌ها آنلاین نوبت می‌گیرند و شما همه‌ی نوبت‌ها را در یک تقویم می‌بینید.",
    steps: [
      "«نوبت‌ها › تنظیمات» را باز کنید: نوبت‌دهی را روشن کنید و منطقه‌ی زمانی، ساعت کاری، استراحت‌ها، خدمات، کارکنان و حداقل فاصله‌ی رزرو را تعیین کنید.",
      "بلوک «رزرو نوبت» را به یک صفحه اضافه کنید. مشتری خدمت، روز و ساعت را انتخاب می‌کند و تأییدیه‌ای با لینک تغییر یا لغو می‌گیرد.",
      "در «تقویم» و «فهرست»، هر نوبت را انجام‌شده، غایب یا لغوشده علامت بزنید.",
      "برای یک خدمت می‌توان پیش‌پرداخت با Stripe گرفت (باید «توسعه‌دهنده › پرداخت‌ها» متصل باشد).",
    ],
  },
  {
    id: "reviews", icon: "star", tab: "booking", video: "reviews",
    title: "نظر مشتریان و گوگل",
    intro: "فقط مشتری‌ای که نوبتش انجام شده می‌تواند یک بار نظر بدهد. تا شما تأیید نکنید، چیزی در سایت نمایش داده نمی‌شود.",
    steps: [
      "در «نوبت‌ها › نظرها»، «در ایمیل تشکر نظر بخواه» را روشن کنید. اگر سرویس ایمیل ندارید، در «فهرست» از «کپی لینک نظر» استفاده کنید و خودتان بفرستید.",
      "نظرهای تازه در «نظرها» منتظر می‌مانند. روی «تأیید» یا «پنهان کردن» بزنید. هرگز متن مشتری را ویرایش نمی‌کنید.",
      "بلوک «نظر مشتریان» را اضافه کنید و «نمایش» را روی «نظرهای تأییدشده‌ی مشتریان» بگذارید: نظرهای تأییدشده با برچسب «مراجعه‌ی تأییدشده» آنجا نمایش داده می‌شوند.",
      "در «نوبت‌ها › تنظیمات › Google Business»، Place ID خود را وارد کنید: لینک نظر گوگل به همه‌ی نظردهندگان پیشنهاد می‌شود. با کلید Places API، بلوک «نظرهای گوگل» امتیاز و نظرهای اخیر شما در گوگل را با ذکر منبع نشان می‌دهد.",
    ],
    tips: ["گوگل اجازه نمی‌دهد فقط از مشتریان راضی نظر خواسته شود؛ برای همین لینک گوگل به همه پیشنهاد می‌شود، هرچه نوشته باشند."],
  },
  {
    id: "sms", icon: "mail", tab: "booking",
    title: "پیامک (Twilio)",
    intro: "پیامک هنگام تأیید نوبت و پیش از آن، برای مشتری‌هایی که بخواهند.",
    steps: [
      "یک حساب Twilio و یک شماره تلفن (یا Messaging Service) بسازید.",
      "در «نوبت‌ها › تنظیمات › پیامک»، Account SID، Auth Token و فرستنده را بچسبانید و «اتصال Twilio» را بزنید.",
      "یک پیامک آزمایشی به تلفن خودتان بفرستید، سپس «پیشنهاد پیامک در فرم رزرو» را روشن کنید.",
    ],
    tips: ["مشتری‌ای که STOP بفرستد دیگر هیچ پیامکی نمی‌گیرد. Twilio برای هر پیامک هزینه می‌گیرد."],
  },
  {
    id: "gift-cards", icon: "gift", tab: "booking", video: "gift-cards",
    title: "کارت هدیه",
    intro: "کارت هدیه را آنلاین بفروشید و در محل یا هنگام رزرو از آن برداشت کنید.",
    steps: [
      "Stripe را در «توسعه‌دهنده › پرداخت‌ها» وصل کنید، سپس بلوک «کارت‌های هدیه» را به یک صفحه اضافه کنید: مبلغ‌ها، واحد پول و امکان انتخاب مبلغ دلخواه را تعیین کنید.",
      "خریدار در Stripe پرداخت می‌کند. کد ایمیل می‌شود (برای کسی که کارت برای اوست، با رسیدی برای خریدار) و در صفحه هم نمایش داده می‌شود.",
      "در محل: «نوبت‌ها › کارت‌های هدیه › برداشت از کارت هدیه». کد مشتری و مبلغ را وارد کنید و «برداشت» را بزنید.",
      "«پذیرش کارت هدیه در فرم رزرو» را روشن کنید: اگر موجودی کارت پیش‌پرداخت را پوشش دهد آن را می‌پردازد، وگرنه روی نوبت ثبت می‌شود.",
      "خودتان هم می‌توانید کارت صادر کنید (فروش نقدی)، مبلغی را به کارت برگردانید، کارت را باطل کنید یا دوباره ایمیلش کنید.",
    ],
    tips: ["کارت‌هایی که وقتی Stripe در حالت آزمایشی است خریده شوند «آزمایشی» علامت می‌خورند: ارزش واقعی ندارند."],
  },
  {
    id: "seo", icon: "trend", tab: "seo",
    title: "موتورهای جستجو و سرعت",
    intro: "کارهای فنی برای شما انجام شده است: نقشه‌ی سایت، داده‌ی ساختاریافته، ایندکس فوری و صفحه‌های سریع.",
    steps: [
      "در «سئو» هر صفحه امتیازی دارد با آنچه باید اصلاح شود. به هر صفحه عنوان و توضیح بدهید.",
      "یک بار ‎/sitemap.xml را در Google Search Console ثبت کنید: خودش به‌روز می‌شود.",
      "همه‌ی قالب‌های داخلی پیش از هر نسخه با Lighthouse سنجیده می‌شوند: سرعت ۸۰ به بالا، دسترس‌پذیری، رویه‌های درست و سئو ۹۵ به بالا.",
    ],
  },
  {
    id: "languages", icon: "globe", tab: "site",
    title: "زبان‌ها",
    intro: "سایت می‌تواند انگلیسی، فرانسوی و فارسی باشد (راست‌به‌چپ، با تقویم شمسی برای نوبت‌دهی).",
    steps: [
      "زبان‌های سایت را در «اطلاعات سایت» انتخاب کنید.",
      "در ویرایشگر، زبان را از بالا عوض کنید: هر متن برای هر زبان مقدار خودش را دارد. هوش مصنوعی می‌تواند صفحه را به‌صورت پیش‌نویس ترجمه کند.",
      "پنل مدیریت هم زبان خودش را دارد: آن را بالای پنل انتخاب کنید.",
    ],
  },
  {
    id: "updates", icon: "refresh", tab: "updates",
    title: "به‌روزرسانی و پشتیبان‌گیری",
    intro: "نسخه‌ی تازه‌ی EdgePress را از خود پنل نصب کنید. محتوا، تنظیمات و کلیدهای شما حفظ می‌شوند.",
    steps: [
      "«به‌روزرسانی» را باز کنید. وقتی نسخه‌ی تازه آمد، یک توکن Cloudflare با دسترسی‌های نشان‌داده‌شده (با اعتبار ۲۴ ساعت یا کمتر) بسازید و بچسبانید.",
      "به‌روزرسانی با گواهی GitHub آن بررسی می‌شود، اول با ۰٪ امتحان می‌شود و بعد به بازدیدکننده‌ها می‌رسد. اگر چیزی درست نباشد، نسخه‌ی فعلی همچنان کار می‌کند.",
      "«برگرداندن آخرین به‌روزرسانی» نسخه‌ی قبلی را برمی‌گرداند. توکن فقط یک بار استفاده می‌شود و هرگز ذخیره نمی‌شود.",
      "پشتیبان بگیرید: «امنیت › پشتیبان‌گیری و بازیابی» همه چیز را دانلود می‌کند و پشتیبان‌گیری زمان‌بندی‌شده هم خودکار اجرا می‌شود.",
    ],
  },
  {
    id: "security", icon: "shield-ok", tab: "settings",
    title: "تیم و امنیت",
    intro: "به تیم فقط همان دسترسی‌ای را بدهید که لازم دارند.",
    steps: [
      "در «امنیت» اعضای تیم را اضافه کنید و تعیین کنید هر کدام کدام بخش‌ها را ببیند.",
      "ورود دومرحله‌ای را برای مالک روشن کنید.",
      "«گزارش رویدادها» هر کار حساس را ثبت می‌کند: چه کسی، چه کاری، چه زمانی.",
    ],
  },
];

export const HELP: Record<HelpLang, HelpSection[]> = { en: EN, fa: FA };
export const HELP_UI: Record<HelpLang, { heading: string; lead: string; guide: string; open: string; watch: string; search: string; none: string }> = {
  en: { heading: "How to run your website", lead: "The key tasks, each a two-minute read. Some have a short recording.", guide: "Full guide", open: "Open", watch: "Watch", search: "Search the guide", none: "Nothing found." },
  fa: { heading: "چطور سایت خود را اداره کنید", lead: "کارهای اصلی، هر کدام در دو دقیقه. برخی یک فیلم کوتاه هم دارند.", guide: "راهنمای کامل", open: "باز کردن", watch: "تماشا", search: "جستجو در راهنما", none: "چیزی پیدا نشد." },
};
export const GUIDE_URL: Record<HelpLang, string> = {
  en: "https://github.com/Mo-mac67/edgepress/blob/main/docs/GUIDE.md",
  fa: "https://github.com/Mo-mac67/edgepress/blob/main/docs/GUIDE.fa.md",
};
