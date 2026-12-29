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
 * The editor's icons: Tabler, the set Tingly Box uses, at one stroke weight.
 * Call sites use these names, never Tabler directly, so the set can change in one place.
 */
const tabler =
  (I: ComponentType<IconProps>, size = 16) =>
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
export const PlayFilled = tabler(IconPlayerPlayFilled, 14);
export const PauseFilled = tabler(IconPlayerPauseFilled, 14);
export const Panel = tabler(IconLayoutSidebarRight);
/** the request bar's switch into the conversation column, and back to the bottom of the work (#668) */
export const DockLeft = tabler(IconLayoutSidebarLeftExpand, 15);
export const DockRight = tabler(IconLayoutSidebarLeftCollapse, 15);
export const Chevron = ({ open = true }: { open?: boolean }) => (open ? <IconChevronDown size={12} stroke={2} aria-hidden="true" /> : <IconChevronRight size={12} stroke={2} aria-hidden="true" />);
// layer switches (hide, lock)
export const Eye = tabler(IconEye, 14);
export const EyeOff = tabler(IconEyeOff, 14);
export const Lock = tabler(IconLock, 14);
export const Unlock = tabler(IconLockOpen, 14);
export const Caret = () => <IconChevronDown size={12} stroke={2} aria-hidden="true" />;
export const History = tabler(IconHistory, 14);
/** A doc tab's saved versions; History is the change log of the whole project, so the two never share an icon. */
export const VersionsIcon = tabler(IconVersions, 14);
export const Expand = tabler(IconArrowsMaximize, 14);
export const Download = tabler(IconDownload, 14);
export const Plus = tabler(IconPlus, 14);
export const AddReaction = tabler(IconMoodPlus, 15);
export const Minus = tabler(IconMinus, 14);
export const Close = tabler(IconX, 14);
/** The conversation pane (a doc's comments keep `Message`). */
export const Conversation = tabler(IconMessageCircle, 14);
export const Home = tabler(IconHome);
export const Star = tabler(IconStar, 14);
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
export const Bug = tabler(IconBug, 14);
export const Language = tabler(IconLanguage, 15);
export const Sliders = tabler(IconAdjustmentsHorizontal, 15);
export const External = tabler(IconExternalLink, 12);
export const Check = tabler(IconCheck, 14);
export const Rename = tabler(IconPencil, 14);
export const GroupFolder = tabler(IconFolder, 14);
export const FolderOpen = tabler(IconFolderOpen, 14);
export const Unlink = tabler(IconUnlink, 14);
export const ListLayout = tabler(IconLayoutList, 16);
export const GridLayout = tabler(IconLayoutGrid, 16);
export const Trash = tabler(IconTrash, 14);
export const Undo = tabler(IconArrowBackUp);
export const Redo = tabler(IconArrowForwardUp);
export const Send = tabler(IconArrowUp);
export const Stop = tabler(IconPlayerStopFilled);
export const Sparkle = tabler(IconSparkles);
export const Corners = tabler(IconBorderCorners, 14);
export const Sides = tabler(IconBorderOuter, 14);
export const Wrap = tabler(IconTextWrap, 14);
export const ArrowRight = tabler(IconArrowRight, 14);
export const ArrowDown = tabler(IconArrowDown, 14);

// alignment of an element inside its parent
export const AlignLeft = tabler(IconLayoutAlignLeft, 14);
export const AlignCenterH = tabler(IconLayoutAlignCenter, 14);
export const AlignRight = tabler(IconLayoutAlignRight, 14);
export const AlignTop = tabler(IconLayoutAlignTop, 14);
export const AlignMiddle = tabler(IconLayoutAlignMiddle, 14);
export const AlignBottom = tabler(IconLayoutAlignBottom, 14);
export const DistributeH = tabler(IconLayoutDistributeHorizontal, 14);
export const DistributeV = tabler(IconLayoutDistributeVertical, 14);
export const TextLeft = tabler(IconAlignLeft, 14);
export const TextCenter = tabler(IconAlignCenter, 14);
export const TextRight = tabler(IconAlignRight, 14);
export const TextJustify = tabler(IconAlignJustified, 14);
export const NoneI = tabler(IconBan, 14);
export const Picture = tabler(IconPhoto);
export const CopyPicture = tabler(IconCopy);
export const ZoomIn = tabler(IconZoomIn);
export const ZoomOut = tabler(IconZoomOut);
export const MagicMove = tabler(IconArrowsRightLeft);
export const Clip = tabler(IconPaperclip);
export const FileText = tabler(IconFileText, 14);
export const Search = tabler(IconSearch, 16);
export const ImportI = tabler(IconFileImport);
export const Transfer = tabler(IconArrowsExchange);
export const Film = tabler(IconMovie, 14);
export const Gif = tabler(IconGif, 14);
export const VectorI = tabler(IconVector, 14);
export const FileSvg = tabler(IconFileTypeSvg, 14);
export const Alpha = tabler(IconBackground, 14);
export const Info = tabler(IconInfoCircle, 14);
export const FilePdf = tabler(IconFileTypePdf, 14);
export const FileWord = tabler(IconFileTypeDocx, 14);
export const Wechat = tabler(IconBrandWechat, 14);
export const FileZip = tabler(IconFileZip, 14);

// what an agent is doing (RunFeed)
export const StepRead = tabler(IconBook, 14);
export const StepSearch = tabler(IconSearch, 14);
export const StepEdit = tabler(IconEdit, 14);
export const StepRun = tabler(IconTerminal2, 14);
export const StepPlan = tabler(IconListCheck, 14);
export const StepSay = tabler(IconMessageCircle, 14);
export const Spinner = ({ size = 14 }: { size?: number }) => (
  <span className="spin" aria-hidden="true">
    <IconLoader2 size={size} stroke={1.8} />
  </span>
);
export const Done = tabler(IconCircleCheck, 16);
export const Failed = tabler(IconAlertCircle, 16);
/** the agent asks the person before a tool it was not given */
export const AskTool = tabler(IconShieldQuestion, 16);
export const UndoAll = tabler(IconArrowBackUpDouble, 14);
export const Reuse = tabler(IconCornerLeftUp, 14);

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
