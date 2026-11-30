"use client";

import type { CSSProperties } from "react";
import {
  AddRegular, AlertRegular, ArrowClockwiseRegular, ArrowDownloadRegular, ArrowLeftRegular, ArrowRightRegular, ArrowUploadRegular,
  BoardRegular, BookRegular, BuildingRegular, CalendarLtrRegular, CallRegular, CartRegular, ChatHelpRegular, CheckmarkCircleRegular,
  CheckmarkRegular, ChevronDownRegular, ChevronRightRegular, ClockRegular, CloudRegular, CodeRegular, CommentQuoteRegular, CopyRegular,
  DataBarVerticalRegular, DataPieRegular, DataTrendingRegular, DeleteRegular, DismissRegular, DocumentRegular, DocumentTextRegular,
  EditRegular, ErrorCircleRegular, FilterRegular, FlashRegular, FolderRegular, GavelRegular, GlobeRegular, GridRegular, HatGraduationRegular,
  HistoryRegular, HomeRegular, ImageRegular, InfoRegular, LeafOneRegular, LinkRegular, LocationRegular, LockClosedRegular, MailRegular,
  MegaphoneRegular, MoneyRegular, NavigationRegular, OpenRegular, PaintBrushRegular, PeopleRegular, PersonRegular, PlugConnectedRegular,
  QuestionCircleRegular, ReOrderDotsVerticalRegular, RibbonRegular, RulerRegular, SearchRegular, ServerRegular, SettingsRegular,
  ShieldCheckmarkRegular, ShieldRegular, SignOutRegular, SparkleRegular, StarRegular, TagRegular, TextBulletListLtrRegular, WarningRegular,
  WeatherMoonRegular, WeatherSunnyRegular, WrenchRegular, WrenchScrewdriverRegular,
} from "@fluentui/react-icons";
import type { FluentIcon } from "@fluentui/react-icons";
import { Icon as SiteIcon, type IconName } from "@/components/Icon";

/* Admin icons: Microsoft Fluent System Icons (MIT), the set used across Fluent 2 products. Same API as the
   site <Icon>, so panels keep `name="..."`; brand/social glyphs fall back to the site set. */
const FLUENT = {
  bolt: FlashRegular, leaf: LeafOneRegular, home: HomeRegular, building: BuildingRegular, check: CheckmarkRegular,
  "arrow-right": ArrowRightRegular, "arrow-left": ArrowLeftRegular, phone: CallRegular, "map-pin": LocationRegular,
  "map-pin-check": LocationRegular, search: SearchRegular, download: ArrowDownloadRegular, x: DismissRegular,
  "chevron-down": ChevronDownRegular, sun: WeatherSunnyRegular, info: InfoRegular, menu: NavigationRegular,
  refresh: ArrowClockwiseRegular, grip: ReOrderDotsVerticalRegular, chart: DataBarVerticalRegular, gavel: GavelRegular,
  tools: WrenchRegular, user: PersonRegular, list: TextBulletListLtrRegular, mail: MailRegular, lock: LockClosedRegular,
  trash: DeleteRegular, edit: EditRegular, image: ImageRegular, star: StarRegular, award: RibbonRegular, shield: ShieldRegular,
  hammer: WrenchScrewdriverRegular, ruler: RulerRegular, quote: CommentQuoteRegular, clock: ClockRegular,
  "hard-hat": HatGraduationRegular, grid: GridRegular, code: CodeRegular, "arrow-up-right": OpenRegular, loan: MoneyRegular,
  logout: SignOutRegular,
  // Admin-only names
  add: AddRegular, alert: AlertRegular, board: BoardRegular, book: BookRegular, calendar: CalendarLtrRegular, cart: CartRegular,
  help: ChatHelpRegular, ok: CheckmarkCircleRegular, "chevron-right": ChevronRightRegular, cloud: CloudRegular, copy: CopyRegular,
  pie: DataPieRegular, trend: DataTrendingRegular, document: DocumentRegular, page: DocumentTextRegular, error: ErrorCircleRegular,
  filter: FilterRegular, folder: FolderRegular, globe: GlobeRegular, history: HistoryRegular, link: LinkRegular,
  megaphone: MegaphoneRegular, paint: PaintBrushRegular, people: PeopleRegular, plug: PlugConnectedRegular,
  question: QuestionCircleRegular, server: ServerRegular, settings: SettingsRegular, "shield-ok": ShieldCheckmarkRegular,
  sparkle: SparkleRegular, tag: TagRegular, upload: ArrowUploadRegular, warning: WarningRegular, moon: WeatherMoonRegular,
} satisfies Record<string, FluentIcon>;

export type AdminIconName = keyof typeof FLUENT | IconName;

export function Icon({ name, size = 20, className, style }: { name: AdminIconName; size?: number; className?: string; style?: CSSProperties }) {
  const F = (FLUENT as Record<string, FluentIcon>)[name];
  if (!F) return <SiteIcon name={name as IconName} size={size} className={className} style={style} />;
  return <F aria-hidden="true" className={className} style={{ fontSize: size, width: size, height: size, flexShrink: 0, ...style }} />;
}
