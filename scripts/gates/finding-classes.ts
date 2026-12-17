// Single rule classification for all static gates (plan/2026-12-17-style-listed.md).
// "flag" keeps blocking until the owner decides otherwise.
// Unknown rules block, except Biome style, complexity, performance, format and assist rules.

export type FindingClass = "blocks" | "listed";
export type FindingTool =
  | "biome"
  | "dupes"
  | "fallow"
  | "periphery"
  | "swift-ast"
  | "swiftlint";

type RawClass = "blocks" | "flag" | "listed";

const BIOME_LISTED_PREFIXES = [
  "assist/",
  "lint/complexity/",
  "lint/performance/",
  "lint/style/",
] as const;

const SWIFTLINT_PREFIXES = ["ceiling/", "production/", "tests/"] as const;

const FALLOW_LISTED_CATEGORIES = new Set([
  "shallow-directory",
  "unused_class_members",
  "unused_component_emits",
  "unused_component_inputs",
  "unused_component_outputs",
  "unused_component_props",
  "unused_effect_layers",
  "unused_enum_members",
  "unused_exports",
  "unused_files",
  "unused_load_data_keys",
  "unused_namespace_members",
  "unused_server_actions",
  "unused_store_members",
  "unused_svelte_events",
  "unused_tagged_errors",
  "unused_types",
]);

const BASELINE_TOOLS: Record<string, FindingTool> = {
  "biome-baseline.json": "biome",
  "fallow-baseline.json": "fallow",
  "fallow-dupes-baseline.json": "dupes",
  "fallow-policy-baseline.json": "fallow",
  "periphery-baseline.json": "periphery",
  "swift-ast-baseline.json": "swift-ast",
  "swiftlint-baseline.json": "swiftlint",
};

const BIOME_RULES: Record<string, RawClass> = {
  "An async interval overlaps its own slow turns: chain setTimeout": "blocks",
  "An xOf function is pure and synchronous": "listed",
  "assist/source/organizeImports": "listed",
  "assist/source/useSortedProperties": "listed",
  "Export sends only with an AnsweredSend parameter": "blocks",
  format: "listed",
  "Invalidate projections on source changes": "blocks",
  "Iterate the shared processing step inventory": "flag",
  "Keep CLI objects in command adapters": "listed",
  "lint/complexity/noExcessiveLinesPerFunction": "listed",
  "lint/complexity/noImplicitCoercions": "listed",
  "lint/complexity/noImportantStyles": "listed",
  "lint/complexity/useMathMinMax": "listed",
  "lint/complexity/useRegexpTest": "listed",
  "lint/complexity/useWhile": "listed",
  "lint/correctness/noComponentHookFactories": "blocks",
  "lint/correctness/noUndeclaredDependencies": "blocks",
  "lint/correctness/noUnresolvedImports": "blocks",
  "lint/correctness/useHookAtTopLevel": "blocks",
  "lint/correctness/useJsonImportAttributes": "flag",
  "lint/nursery/noArrayForEach": "listed",
  "lint/nursery/noArrayReduce": "listed",
  "lint/nursery/noArraySortForMinMax": "flag",
  "lint/nursery/noBaseToString": "blocks",
  "lint/nursery/noBreakInNestedLoop": "flag",
  "lint/nursery/noChainedComparison": "blocks",
  "lint/nursery/noConfusingArraySplice": "flag",
  "lint/nursery/noDanglingUnderscore": "listed",
  "lint/nursery/noDynamicDelete": "listed",
  "lint/nursery/noEagerArrayMethodsInLoops": "listed",
  "lint/nursery/noExcessiveNestedBlocks": "listed",
  "lint/nursery/noFloatingPromises": "blocks",
  "lint/nursery/noImmediateMutation": "listed",
  "lint/nursery/noImpliedEval": "blocks",
  "lint/nursery/noJsonUnsafeValues": "blocks",
  "lint/nursery/noMapSpread": "blocks",
  "lint/nursery/noMisleadingReturnType": "listed",
  "lint/nursery/noMisusedPromises": "blocks",
  "lint/nursery/noMisusedSpread": "blocks",
  "lint/nursery/noMixedReturns": "flag",
  "lint/nursery/noMutableExports": "listed",
  "lint/nursery/noNegatedArrayPredicate": "listed",
  "lint/nursery/noNestedTemplateLiterals": "listed",
  "lint/nursery/noNewArray": "listed",
  "lint/nursery/noNull": "listed",
  "lint/nursery/noProcessExit": "flag",
  "lint/nursery/noPromiseExecutorReturn": "blocks",
  "lint/nursery/noReactObjectTypeAsDefaultProp": "listed",
  "lint/nursery/noRedundantTypeConstituents": "listed",
  "lint/nursery/noReturnArrayPush": "blocks",
  "lint/nursery/noReturnInTest": "listed",
  "lint/nursery/noSyncMethods": "listed",
  "lint/nursery/noTailwindArbitraryValue": "listed",
  "lint/nursery/noTailwindLegacyUtilities": "listed",
  "lint/nursery/noTestHooks": "listed",
  "lint/nursery/noThisOutsideOfClass": "blocks",
  "lint/nursery/noUndeclaredClasses": "flag",
  "lint/nursery/noUnmodifiedLoopCondition": "blocks",
  "lint/nursery/noUnnecessaryStringTrim": "listed",
  "lint/nursery/noUnreadableForOfExpression": "listed",
  "lint/nursery/noUnresolvedDefaultImport": "blocks",
  "lint/nursery/noUnsafePlusOperands": "blocks",
  "lint/nursery/noUnsafeReturn": "flag",
  "lint/nursery/noUnsafeTypeAssertion": "flag",
  "lint/nursery/noUnusedClasses": "listed",
  "lint/nursery/noUselessAssignment": "listed",
  "lint/nursery/noUselessCall": "listed",
  "lint/nursery/noUselessDateGetTime": "listed",
  "lint/nursery/noUselessDefaultAssignment": "listed",
  "lint/nursery/noUselessFallbackInSpread": "listed",
  "lint/nursery/noUselessRecursion": "flag",
  "lint/nursery/noUselessSpread": "listed",
  "lint/nursery/noUselessTypeConversion": "listed",
  "lint/nursery/noZeroFractions": "listed",
  "lint/nursery/useAccessorPairs": "listed",
  "lint/nursery/useAtomicUpdates": "blocks",
  "lint/nursery/useAwaitThenable": "blocks",
  "lint/nursery/useBetterDomTraversing": "listed",
  "lint/nursery/useBlockStatementOverIife": "listed",
  "lint/nursery/useCalledWith": "listed",
  "lint/nursery/useCapitalizedConstructors": "listed",
  "lint/nursery/useCatchErrorName": "listed",
  "lint/nursery/useConsistentBooleanName": "listed",
  "lint/nursery/useConsistentBooleanProps": "listed",
  "lint/nursery/useConsistentExistenceIndexCheck": "listed",
  "lint/nursery/useConsistentFunctionStyle": "listed",
  "lint/nursery/useConsistentIndexedObjectStyle": "listed",
  "lint/nursery/useControlLabel": "blocks",
  "lint/nursery/useCustomErrorDefinition": "listed",
  "lint/nursery/useEarlyContinue": "listed",
  "lint/nursery/useElseIf": "listed",
  "lint/nursery/useExpectToContain": "listed",
  "lint/nursery/useExpectToHaveBeenCalled": "listed",
  "lint/nursery/useExpectToHaveLength": "listed",
  "lint/nursery/useExpectToStrictEqual": "listed",
  "lint/nursery/useExplicitReturnType": "listed",
  "lint/nursery/useExplicitType": "listed",
  "lint/nursery/useFencedCodeLanguage": "listed",
  "lint/nursery/useLayeredStyles": "listed",
  "lint/nursery/useLogicalProperties": "listed",
  "lint/nursery/useLowercaseTestTitle": "listed",
  "lint/nursery/useNamedFunction": "listed",
  "lint/nursery/useNegativeIndex": "listed",
  "lint/nursery/useNullishCoalescing": "flag",
  "lint/nursery/usePackageJsonCpu": "listed",
  "lint/nursery/usePackageJsonEngines": "listed",
  "lint/nursery/usePromiseRejectErrors": "flag",
  "lint/nursery/useReactCompiler": "flag",
  "lint/nursery/useReactFunctionComponentDefinition": "listed",
  "lint/nursery/useReactNamingConvention": "listed",
  "lint/nursery/useRegexpExec": "listed",
  "lint/nursery/useSetMethods": "listed",
  "lint/nursery/useSingleTopLevelHeading": "listed",
  "lint/nursery/useStrictBooleanExpressions": "flag",
  "lint/nursery/useStringStartsEndsWith": "listed",
  "lint/nursery/useTailwindSortedClasses": "listed",
  "lint/nursery/useTailwindStaticClassStrings": "flag",
  "lint/nursery/useTopLevelDescribe": "listed",
  "lint/nursery/useTopLevelHeading": "listed",
  "lint/nursery/useValidTestTitle": "listed",
  "lint/performance/noAwaitInLoops": "listed",
  "lint/performance/noImgElement": "listed",
  "lint/performance/noJsxPropsBind": "listed",
  "lint/performance/noReExportAll": "listed",
  "lint/security/noSecrets": "blocks",
  "lint/security/useIframeSandbox": "blocks",
  "lint/style/noContinue": "listed",
  "lint/style/noDefaultExport": "listed",
  "lint/style/noDescendingSpecificity": "listed",
  "lint/style/noExcessiveClassesPerFile": "listed",
  "lint/style/noHexColors": "listed",
  "lint/style/noImplicitBoolean": "listed",
  "lint/style/noInlineStyles": "listed",
  "lint/style/noJsxLiterals": "listed",
  "lint/style/noMagicNumbers": "listed",
  "lint/style/noNegationElse": "listed",
  "lint/style/noNestedTernary": "listed",
  "lint/style/noProcessEnv": "listed",
  "lint/style/noTopLevelLiterals": "listed",
  "lint/style/useBlockStatements": "listed",
  "lint/style/useComponentExportOnlyModules": "listed",
  "lint/style/useConsistentTypeDefinitions": "listed",
  "lint/style/useDestructuring": "listed",
  "lint/style/useDomQuerySelector": "listed",
  "lint/style/useExplicitLengthCheck": "listed",
  "lint/style/useExportsLast": "listed",
  "lint/style/useGlobalThis": "listed",
  "lint/style/useImportsFirst": "listed",
  "lint/style/useNamedCaptureGroup": "listed",
  "lint/style/useNamingConvention": "listed",
  "lint/style/useSingleVarDeclarator": "listed",
  "lint/style/useTestHooksInOrder": "listed",
  "lint/style/useTestHooksOnTop": "listed",
  "lint/style/useUnicodeRegex": "listed",
  "lint/suspicious/noConditionalExpect": "blocks",
  "lint/suspicious/noConsole": "flag",
  "lint/suspicious/noDeprecatedImports": "listed",
  "lint/suspicious/noExplicitAny": "flag",
  "lint/suspicious/noExportsInTest": "listed",
  "lint/suspicious/noFocusedTests": "blocks",
  "lint/suspicious/noLoopFunc": "blocks",
  "lint/suspicious/noMisplacedAssertion": "listed",
  "lint/suspicious/noReactSpecificProps": "listed",
  "lint/suspicious/noShadow": "listed",
  "lint/suspicious/noUnnecessaryConditions": "flag",
  "lint/suspicious/useArraySortCompare": "blocks",
  "lint/suspicious/useBaseline": "flag",
  "lint/suspicious/useExpect": "blocks",
  "Log through core/log, not console": "flag",
  "Memory model calls see words only": "blocks",
  "Observe or propagate rejected work": "blocks",
  "Read from a cursor or a range, not from the epoch": "flag",
  "Read the platform through its seam": "flag",
  "Recorded content is data, never a system message": "blocks",
  "Register connector tools through mcp-tool": "blocks",
  "Run schema versions through the release runner": "blocks",
  "This layer reads through a store or core/sqlite, never raw bun:sqlite.":
    "blocks",
  "ts-archive-write-uses-tx-helper": "blocks",
  "ts-mcp-tool-via-registrar": "blocks",
  "ts-mcp-tool-zod-boundary": "blocks",
  "ts-no-async-interval": "blocks",
  "ts-no-async-xOf": "listed",
  "ts-no-commander-in-helpers": "listed",
  "ts-no-direct-run-processing-step": "flag",
  "ts-no-duplicate-card-state-union": "listed",
  "ts-no-ellipsis-slice": "blocks",
  "ts-no-epoch-date": "flag",
  "ts-no-layer-sqlite": "blocks",
  "ts-no-raw-parseArgs-in-scripts": "listed",
  "ts-no-raw-pragma-user-version": "blocks",
  "ts-no-server-console": "flag",
  "ts-no-silent-catch": "blocks",
  "ts-no-tools-in-model-calls": "blocks",
  "ts-no-ttl-projection-expiry": "blocks",
  "ts-platform-check-confined": "flag",
  "ts-recorded-content-wrapped-as-data": "blocks",
  "ts-send-door-signature": "blocks",
  "Use a validated schema at the connector boundary": "blocks",
  "Use parseScriptArgs": "listed",
  "Use sliceWellFormedOf from core/clip-words for ellipsis truncation":
    "blocks",
  "Use the canonical card state type": "listed",
  "Write archived sources through the archive transaction helper": "blocks",
};

const SWIFT_RULES: Record<string, RawClass> = {
  accessibility_label_for_image: "blocks",
  accessibility_trait_for_button: "blocks",
  anonymous_argument_in_multiline_closure: "listed",
  array_init: "listed",
  async_without_await: "listed",
  "ceiling/closure_body_length": "listed",
  "ceiling/cyclomatic_complexity": "listed",
  "ceiling/file_length": "listed",
  "ceiling/function_body_length": "listed",
  "ceiling/type_body_length": "listed",
  closure_body_length: "listed",
  contains_over_filter_is_empty: "listed",
  contains_over_range_nil_comparison: "listed",
  convenience_type: "listed",
  cyclomatic_complexity: "listed",
  discarded_notification_center_observer: "blocks",
  discouraged_default_parameter: "listed",
  discouraged_none_name: "blocks",
  discouraged_optional_boolean: "listed",
  discouraged_optional_collection: "listed",
  empty_collection_literal: "listed",
  empty_count: "listed",
  empty_string: "listed",
  enum_case_associated_values_count: "listed",
  explicit_acl: "listed",
  explicit_enum_raw_value: "listed",
  explicit_top_level_acl: "listed",
  explicit_type_interface: "listed",
  fatal_error_message: "listed",
  file_length: "listed",
  file_name: "listed",
  file_types_order: "listed",
  final_test_case: "listed",
  function_body_length: "listed",
  function_default_parameter_at_end: "listed",
  function_parameter_count: "listed",
  identifier_name: "listed",
  implicit_optional_initialization: "listed",
  implicitly_unwrapped_optional: "blocks",
  incompatible_concurrency_annotation: "flag",
  large_tuple: "listed",
  legacy_multiple: "listed",
  legacy_objc_type: "listed",
  local_doc_comment: "listed",
  missing_docs: "listed",
  multiple_closures_with_trailing_closure: "listed",
  nesting: "listed",
  no_empty_block: "flag",
  no_extension_access_modifier: "listed",
  no_grouping_extension: "listed",
  no_magic_numbers: "listed",
  non_overridable_class_declaration: "listed",
  object_literal: "listed",
  one_declaration_per_file: "listed",
  optional_data_string_conversion: "blocks",
  optional_enum_case_matching: "listed",
  orphaned_doc_comment: "listed",
  pattern_matching_keywords: "listed",
  prefer_asset_symbols: "listed",
  prefer_condition_list: "listed",
  prefer_key_path: "listed",
  prefer_self_in_static_references: "listed",
  prefer_zero_over_explicit_init: "listed",
  prefixed_toplevel_constant: "listed",
  private_swiftui_state: "flag",
  "production/force_try": "blocks",
  "production/force_unwrapping": "blocks",
  raw_value_for_camel_cased_codable_enum: "flag",
  redundant_nil_coalescing: "listed",
  redundant_self: "listed",
  redundant_type_annotation: "listed",
  required_deinit: "listed",
  shorthand_argument: "listed",
  sorted_enum_cases: "listed",
  static_over_final_class: "listed",
  strict_fileprivate: "listed",
  "swift-conditional-directive": "listed",
  "swift-json-decoder-only-in-wire": "listed",
  "swift-navigation-stack-only-in-router": "flag",
  "swift-no-ambient-now": "listed",
  "swift-no-async-orchestration-in-body": "flag",
  "swift-no-default-file-manager": "listed",
  "swift-no-detached-task": "blocks",
  "swift-no-detector-or-formatter-in-body": "listed",
  "swift-no-dispatch-main": "flag",
  "swift-no-fixed-height-or-single-line": "blocks",
  "swift-no-grab-bag-filenames": "listed",
  "swift-no-legacy-observation": "listed",
  "swift-no-literal-sleep": "listed",
  "swift-no-optional-pairing-target": "flag",
  "swift-no-raw-spacing-color-font": "listed",
  "swift-no-retired-glossary-symbols": "listed",
  "swift-no-standard-defaults": "listed",
  "swift-no-step-logic-in-setup-views": "listed",
  "swift-no-test-stopwatch": "listed",
  "swift-no-try-optional": "blocks",
  "swift-no-urlsession-in-views": "listed",
  "swift-preview-inside-debug": "listed",
  "swift-unchecked-sendable": "blocks",
  test_case_accessibility: "listed",
  "tests/force_try": "listed",
  "tests/force_unwrapping": "listed",
  trailing_closure: "listed",
  type_body_length: "listed",
  type_contents_order: "listed",
  type_name: "listed",
  unhandled_throwing_task: "blocks",
  unneeded_escaping: "listed",
  unneeded_throws_rethrows: "listed",
  unused_closure_parameter: "listed",
  unused_enumerated: "listed",
  unused_parameter: "listed",
  variable_shadowing: "listed",
  void_function_in_ternary: "listed",
};

/**
 * Whole steps whose findings (and tool crashes) are listed rather than blocking. Dupes is not one: its findings are
 * listed per key inside `checkFindingBaseline`, so a raised dupes ceiling still fails.
 */
export const LISTED_STEPS: ReadonlySet<string> = new Set(["swift format"]);

const resolveRaw = (raw: RawClass | undefined): FindingClass =>
  raw === "listed" ? "listed" : "blocks";

const biomeClassOf = (key: string): FindingClass => {
  const direct = BIOME_RULES[key];
  if (direct !== undefined) {
    return resolveRaw(direct);
  }
  const sep = key.indexOf(":");
  if (sep >= 0) {
    const byMessage = BIOME_RULES[key.slice(sep + 1)];
    if (byMessage !== undefined) {
      return resolveRaw(byMessage);
    }
  }
  if (
    key === "format" ||
    BIOME_LISTED_PREFIXES.some((prefix: string): boolean =>
      key.startsWith(prefix)
    )
  ) {
    return "listed";
  }
  return "blocks";
};

const swiftLintClassOf = (key: string): FindingClass => {
  const direct = SWIFT_RULES[key];
  if (direct !== undefined) {
    return resolveRaw(direct);
  }
  for (const prefix of SWIFTLINT_PREFIXES) {
    if (!key.startsWith(prefix)) {
      continue;
    }
    const stripped = SWIFT_RULES[key.slice(prefix.length)];
    if (stripped !== undefined) {
      return resolveRaw(stripped);
    }
  }
  return "blocks";
};

const swiftAstClassOf = (key: string): FindingClass => {
  const sep = key.indexOf(":");
  const rule = sep >= 0 ? key.slice(0, sep) : key;
  return resolveRaw(SWIFT_RULES[rule]);
};

const fallowClassOf = (key: string): FindingClass => {
  const sep = key.indexOf(":");
  const rest = sep >= 0 ? key.slice(sep + 1) : key;
  const nextSep = rest.indexOf(":");
  const category = nextSep >= 0 ? rest.slice(0, nextSep) : rest;
  if (
    category.startsWith("health/") ||
    FALLOW_LISTED_CATEGORIES.has(category)
  ) {
    return "listed";
  }
  return "blocks";
};

/** Classifies a static gate finding by tool and structured key before formatting it as text. */
export const classOf = (tool: FindingTool, key: string): FindingClass => {
  switch (tool) {
    case "biome":
      return biomeClassOf(key);
    case "dupes":
    case "periphery":
      return "listed";
    case "fallow":
      return fallowClassOf(key);
    case "swift-ast":
      return swiftAstClassOf(key);
    case "swiftlint":
      return swiftLintClassOf(key);
    default:
      return "blocks";
  }
};

/** Maps a finding baseline file path to its gate tool. */
export const toolOfBaseline = (file: string): FindingTool | undefined => {
  const name = file.slice(file.lastIndexOf("/") + 1);
  return BASELINE_TOOLS[name];
};
