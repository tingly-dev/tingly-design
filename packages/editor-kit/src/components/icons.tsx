import type { ComponentType } from 'react';
import { IconBrandWechat, IconFolder, IconFolderOpen, IconLayoutList, IconSection, IconShieldQuestion, IconUnlink } from '@tabler/icons-react';
import {
  IconAlignCenter,
  IconFileZip,
  IconAlignJustified,
  IconAlignLeft,
  IconAlignRight,
  IconArrowBackUp,
  IconArrowDown,
  IconArrowForwardUp,
  IconArrowRight,
  IconArrowUp,
  IconArrowUpRight,
  IconArrowsDiagonal,
  IconArrowsMaximize,
  IconArrowsExchange,
  IconBan,
  IconBorderCorners,
  IconBorderOuter,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconColumns,
  IconComponents,
  IconDiamond,
  IconDownload,
  IconEye,
  IconEyeOff,
  IconForms,
  IconFileImport,
  IconFileText,
  IconFileTypeDocx,
  IconFileTypePdf,
  IconFrame,
  IconHandStop,
  IconHistory,
  IconVersions,
  IconGif,
  IconFileTypeSvg,
  IconBackground,
  IconInfoCircle,
  IconMovie,
  IconLayoutAlignBottom,
  IconLayoutAlignCenter,
  IconLayoutAlignLeft,
  IconLayoutAlignMiddle,
  IconLayoutAlignRight,
  IconLayoutAlignTop,
  IconLayoutDistributeHorizontal,
  IconLayoutDistributeVertical,
  IconLayoutGrid,
  IconLayoutRows,
  IconLayoutSidebarRight,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconLine,
  IconLink,
  IconLock,
  IconLockOpen,
  IconMinus,
  IconNote,
  IconOval,
  IconPaperclip,
  IconPencil,
  IconPhoto,
  IconZoomIn,
  IconArrowsRightLeft,
  IconZoomOut,
  IconCopy,
  IconPlayerPauseFilled,
  IconPlayerPlay,
  IconPlayerPlayFilled,
  IconPlayerStopFilled,
  IconMoodPlus,
  IconPlus,
  IconPointer,
  IconRectangle,
  IconRepeat,
  IconShape,
  IconSparkles,
  IconSquare,
  IconTextWrap,
  IconTrash,
  IconTypography,
  IconVector,
  IconX,
  IconBook,
  IconSearch,
  IconEdit,
  IconTerminal2,
  IconListCheck,
  IconLoader2,
  IconMessageCircle,
  IconAlertCircle,
  IconCircleCheck,
  IconArrowBackUpDouble,
  IconCornerLeftUp,
  IconHome,
  IconStar,
  IconDots,
  IconRefresh,
  IconKeyboard,
  IconMoon,
  IconPalette,
  IconSun,
  IconCode,
  IconDatabase,
  IconTarget,
  IconMessage,
  IconMessage2Check,
  IconChecklist,
  IconPresentation,
  IconBug,
  IconLanguage,
  IconExternalLink,
  IconAdjustmentsHorizontal,
  IconVolume,
  IconVolumeOff,
  type IconProps,
} from '@tabler/icons-react';

/**
 * Tingly Box's icon steps (`iconSize` in `@tingly/ui/theme/iconSize`), written out rather than imported so the
 * portal SDK bundle, which draws these icons, stays free of `@tingly/ui`; `apps/editor/test/cssTokens.test.ts`
 * keeps the two equal.
 */
export const iconSize = { xs: 14, sm: 16 } as const;

/**
 * The editor's icons: Tabler, the set Tingly Box uses, at one stroke weight.
 * Call sites use these names, never Tabler directly, so the set can change in one place. Sizes are
 * Tingly Box's `iconSize` steps (xs 14 for a caret or a row's switch, sm 16 for an action).
 */
const tabler =
  (I: ComponentType<IconProps>, size: number = iconSize.sm) =>
  ({ size: s = size }: { size?: number } = {}) => <I size={s} stroke={1.6} aria-hidden="true" />;

export const Cursor = tabler(IconPointer);
export const ScaleI = tabler(IconArrowsDiagonal);
export const Hand = tabler(IconHandStop);
export const TextT = tabler(IconTypography);
export const Frame = tabler(IconFrame);
export const SectionI = tabler(IconSection);
export const Linked = tabler(IconLink);
export const Note = tabler(IconNote);
export const Volume = tabler(IconVolume);
export const VolumeOff = tabler(IconVolumeOff);
export const Pen = tabler(IconPencil);
export const Shapes = tabler(IconShape);
export const Rect = tabler(IconSquare);
export const Oval = tabler(IconOval);
export const LineI = tabler(IconLine);
export const ArrowI = tabler(IconArrowUpRight);
export const Play = tabler(IconPlayerPlay);
export const PlayFilled = tabler(IconPlayerPlayFilled, iconSize.xs);
export const PauseFilled = tabler(IconPlayerPauseFilled, iconSize.xs);
export const Panel = tabler(IconLayoutSidebarRight);
/** the request bar's switch into the conversation column, and back to the bottom of the work (#668) */
export const DockLeft = tabler(IconLayoutSidebarLeftExpand, iconSize.sm);
export const DockRight = tabler(IconLayoutSidebarLeftCollapse, iconSize.sm);
export const Chevron = ({ open = true }: { open?: boolean }) => (open ? <IconChevronDown size={iconSize.xs} stroke={2} aria-hidden="true" /> : <IconChevronRight size={iconSize.xs} stroke={2} aria-hidden="true" />);
// layer switches (hide, lock)
export const Eye = tabler(IconEye, iconSize.xs);
export const EyeOff = tabler(IconEyeOff, iconSize.xs);
export const Lock = tabler(IconLock, iconSize.xs);
export const Unlock = tabler(IconLockOpen, iconSize.xs);
export const Caret = () => <IconChevronDown size={iconSize.xs} stroke={2} aria-hidden="true" />;
export const History = tabler(IconHistory, iconSize.xs);
/** A doc tab's saved versions; History is the change log of the whole project, so the two never share an icon. */
export const VersionsIcon = tabler(IconVersions, iconSize.xs);
export const Expand = tabler(IconArrowsMaximize, iconSize.xs);
export const Download = tabler(IconDownload, iconSize.xs);
export const Plus = tabler(IconPlus, iconSize.xs);
export const AddReaction = tabler(IconMoodPlus, iconSize.sm);
export const Minus = tabler(IconMinus, iconSize.xs);
export const Close = tabler(IconX, iconSize.xs);
/** The conversation pane (a doc's comments keep `Message`). */
export const Conversation = tabler(IconMessageCircle, iconSize.xs);
export const Home = tabler(IconHome);
export const Star = tabler(IconStar, iconSize.xs);
export const More = tabler(IconDots);
export const Refresh = tabler(IconRefresh);
export const Keyboard = tabler(IconKeyboard);
export const Moon = tabler(IconMoon);
export const Palette = tabler(IconPalette);
export const Sun = tabler(IconSun);
export const CodeI = tabler(IconCode);
export const FilesI = tabler(IconFolder);
export const Database = tabler(IconDatabase);
export const Target = tabler(IconTarget);
export const Message = tabler(IconMessage);
export const ReviewI = tabler(IconMessage2Check);
export const Checklist = tabler(IconChecklist);
export const Presentation = tabler(IconPresentation);
export const Bug = tabler(IconBug, iconSize.xs);
export const Language = tabler(IconLanguage, iconSize.sm);
export const Sliders = tabler(IconAdjustmentsHorizontal, iconSize.sm);
export const External = tabler(IconExternalLink, iconSize.xs);
export const Check = tabler(IconCheck, iconSize.xs);
export const Rename = tabler(IconPencil, iconSize.xs);
export const GroupFolder = tabler(IconFolder, iconSize.xs);
export const FolderOpen = tabler(IconFolderOpen, iconSize.xs);
export const Unlink = tabler(IconUnlink, iconSize.xs);
export const ListLayout = tabler(IconLayoutList, iconSize.sm);
export const GridLayout = tabler(IconLayoutGrid, iconSize.sm);
export const Trash = tabler(IconTrash, iconSize.xs);
export const Undo = tabler(IconArrowBackUp);
export const Redo = tabler(IconArrowForwardUp);
export const Send = tabler(IconArrowUp);
export const Stop = tabler(IconPlayerStopFilled);
export const Sparkle = tabler(IconSparkles);
export const Corners = tabler(IconBorderCorners, iconSize.xs);
export const Sides = tabler(IconBorderOuter, iconSize.xs);
export const Wrap = tabler(IconTextWrap, iconSize.xs);
export const ArrowRight = tabler(IconArrowRight, iconSize.xs);
export const ArrowDown = tabler(IconArrowDown, iconSize.xs);

// alignment of an element inside its parent
export const AlignLeft = tabler(IconLayoutAlignLeft, iconSize.xs);
export const AlignCenterH = tabler(IconLayoutAlignCenter, iconSize.xs);
export const AlignRight = tabler(IconLayoutAlignRight, iconSize.xs);
export const AlignTop = tabler(IconLayoutAlignTop, iconSize.xs);
export const AlignMiddle = tabler(IconLayoutAlignMiddle, iconSize.xs);
export const AlignBottom = tabler(IconLayoutAlignBottom, iconSize.xs);
export const DistributeH = tabler(IconLayoutDistributeHorizontal, iconSize.xs);
export const DistributeV = tabler(IconLayoutDistributeVertical, iconSize.xs);
export const TextLeft = tabler(IconAlignLeft, iconSize.xs);
export const TextCenter = tabler(IconAlignCenter, iconSize.xs);
export const TextRight = tabler(IconAlignRight, iconSize.xs);
export const TextJustify = tabler(IconAlignJustified, iconSize.xs);
export const NoneI = tabler(IconBan, iconSize.xs);
export const Picture = tabler(IconPhoto);
export const CopyPicture = tabler(IconCopy);
export const ZoomIn = tabler(IconZoomIn);
export const ZoomOut = tabler(IconZoomOut);
export const MagicMove = tabler(IconArrowsRightLeft);
export const Clip = tabler(IconPaperclip);
export const FileText = tabler(IconFileText, iconSize.xs);
export const Search = tabler(IconSearch, iconSize.sm);
export const ImportI = tabler(IconFileImport);
export const Transfer = tabler(IconArrowsExchange);
export const Film = tabler(IconMovie, iconSize.xs);
export const Gif = tabler(IconGif, iconSize.xs);
export const VectorI = tabler(IconVector, iconSize.xs);
export const FileSvg = tabler(IconFileTypeSvg, iconSize.xs);
export const Alpha = tabler(IconBackground, iconSize.xs);
export const Info = tabler(IconInfoCircle, iconSize.xs);
export const FilePdf = tabler(IconFileTypePdf, iconSize.xs);
export const FileWord = tabler(IconFileTypeDocx, iconSize.xs);
export const Wechat = tabler(IconBrandWechat, iconSize.xs);
export const FileZip = tabler(IconFileZip, iconSize.xs);

// what an agent is doing (RunFeed)
export const StepRead = tabler(IconBook, iconSize.xs);
export const StepSearch = tabler(IconSearch, iconSize.xs);
export const StepEdit = tabler(IconEdit, iconSize.xs);
export const StepRun = tabler(IconTerminal2, iconSize.xs);
export const StepPlan = tabler(IconListCheck, iconSize.xs);
export const StepSay = tabler(IconMessageCircle, iconSize.xs);
export const Spinner = ({ size = 14 }: { size?: number }) => (
  <span className="spin" aria-hidden="true">
    <IconLoader2 size={size} stroke={1.8} />
  </span>
);
export const Done = tabler(IconCircleCheck, iconSize.sm);
export const Failed = tabler(IconAlertCircle, iconSize.sm);
/** the agent asks the person before a tool it was not given */
export const AskTool = tabler(IconShieldQuestion, iconSize.sm);
export const UndoAll = tabler(IconArrowBackUpDouble, iconSize.xs);
export const Reuse = tabler(IconCornerLeftUp, iconSize.xs);

// layer roles
const ROLES: Record<string, ComponentType<IconProps>> = {
  Column: IconColumns,
  Row: IconLayoutRows,
  Grid: IconLayoutGrid,
  Group: IconLayoutGrid,
  Text: IconTypography,
  Image: IconPhoto,
  Vector: IconVector,
  Button: IconRectangle,
  Input: IconForms,
  Link: IconLink,
  'Repeating group': IconRepeat,
  Condition: IconDiamond,
  Component: IconComponents,
  Artboard: IconFrame,
  Note: IconNote,
  Title: IconTypography,
  Rectangle: IconSquare,
  Oval: IconOval,
  Line: IconLine,
  Arrow: IconArrowUpRight,
  Drawing: IconPencil,
};
export const RoleIcon = ({ role }: { role: string }) => {
  const I = ROLES[role] ?? IconShape;
  return <I size={14} stroke={1.6} aria-hidden="true" />;
};
