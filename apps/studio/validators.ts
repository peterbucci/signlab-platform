import Ajv from "ajv";
import standalone from "ajv/dist/standalone/index.js";
import schema from "../../packages/contracts/features/schema.json";
import architecture from "../../packages/contracts/architectures/schema.json";
// Studio always edits fully expanded plans. Python also accepts omitted defaults on input.
const plan = {
  ...schema,
  required: Object.keys(schema.properties),
  $defs: { Group: { ...schema.$defs.Group, required: Object.keys(schema.$defs.Group.properties) } },
};

const count = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const shape = { type: "array", items: count, minItems: 1, maxItems: 8 };
const text = { type: "string", minLength: 1, maxLength: 128 };
const strings = { type: "array", items: text };
function record(properties: Record<string, object>) {
  return {
    type: "object",
    properties,
    additionalProperties: false,
    required: Object.keys(properties),
  };
}
const preview = record({
  format: { const: "signlab-feature-preview/1" },
  plan_sha256: text,
  streams: strings,
  shape,
  channels: strings,
  valid: count,
  total: count,
  excluded: { enum: [0, 1] },
  estimated_bytes: count,
  stages: { type: "array", items: record({ name: text, shape, valid: count, total: count }) },
});

// Compile only the repository schemas in Node. No renderer eval or dynamic code generation.
export function validators() {
  const ajv = new Ajv({ code: { source: true, esm: true } });
  ajv.addSchema(plan, "plan").addSchema(preview, "preview").addSchema(architecture, "architecture");
  const code = standalone(ajv, {
    validStructure: "plan",
    matches: "preview",
    valid: "architecture",
  });
  return (
    'import lengthHelper from "ajv/dist/runtime/ucs2length.js";\n' +
    code.replaceAll('require("ajv/dist/runtime/ucs2length").default', "lengthHelper")
  );
}
