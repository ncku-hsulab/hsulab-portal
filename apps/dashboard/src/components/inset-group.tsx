/**
 * The list family's older names. New code imports from `./list` (Section, NavigationRow, …);
 * these stay only for pages another branch is still changing (帳號安全 › Passkey, 登入裝置,
 * 應用路由). Remove once those are moved.
 */
export {
  Section as InsetGroup,
  Footnote,
  Row,
  RowButton,
  ToggleRow,
  FieldRow,
  insetControl,
  GroupAction,
  useInGroup,
  type RowTone,
} from "./list";
