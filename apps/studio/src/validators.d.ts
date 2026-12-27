declare module "virtual:studio-validators" {
  export const validStructure: import("ajv").ValidateFunction<
    import("./features/plans/contract").FeaturePlan
  >;
  export const matches: import("ajv").ValidateFunction<import("./features/plans/contract").Preview>;
  export const valid: import("ajv").ValidateFunction<
    import("./features/research/models").Architecture
  >;
}
