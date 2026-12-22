import type { usePage } from "akanjs/client";

export const docText = {
  pageTitle: { en: "Constant Schema Docs", ko: "Constant 스키마 문서" },
  printTitle: { en: "Constant Schema Definition", ko: "Constant 스키마 정의서" },
  summary: {
    en: "Database models, scalar models, enums, and relations from ConstantRegistry.",
    ko: "ConstantRegistry에 등록된 데이터베이스 모델, scalar 모델, enum과 관계입니다.",
  },
  databaseModels: { en: "Database Models", ko: "데이터베이스 모델" },
  scalarModels: { en: "Scalar Models", ko: "scalar 모델" },
  enums: { en: "Enums", ko: "enum" },
  relations: { en: "Relations", ko: "관계" },
  table: { en: "Table", ko: "표" },
  diagram: { en: "Diagram", ko: "다이어그램" },
  search: { en: "Search models or enums", ko: "모델 또는 enum 검색" },
  noDatabaseMatch: { en: "No database model matches.", ko: "일치하는 데이터베이스 모델이 없습니다." },
  enum: { en: "Enum", ko: "enum" },
  key: { en: "Key", ko: "키" },
  refName: { en: "Ref Name", ko: "참조 이름" },
  field: { en: "Field", ko: "필드" },
  type: { en: "Type", ko: "타입" },
  kind: { en: "Kind", ko: "종류" },
  fieldType: { en: "Field Type", ko: "필드 타입" },
  required: { en: "Required", ko: "필수" },
  optional: { en: "Optional", ko: "선택" },
  relation: { en: "Relation", ko: "관계" },
  default: { en: "Default", ko: "기본값" },
  constraints: { en: "Constraints", ko: "제약 조건" },
  values: { en: "Values", ko: "값" },
  description: { en: "Description", ko: "설명" },
  descriptions: { en: "Descriptions", ko: "설명" },
  usedBy: { en: "Used By", ko: "사용처" },
  detail: { en: "Detail", ko: "상세" },
  diagramTitle: { en: "Schema Relationship Diagram", ko: "스키마 관계 다이어그램" },
  selectedModel: { en: "Selected Model", ko: "선택한 모델" },
  external: { en: "External", ko: "외부" },
  selectNode: { en: "Select a node in the diagram.", ko: "다이어그램에서 노드를 선택하세요." },
  unknownOrigin: { en: "Unknown library", ko: "출처 미상" },
} as const;

export const fieldCountText = (count: number) => ({ en: `${count} fields`, ko: `필드 ${count}개` });

export const headsOf = (l: ReturnType<typeof usePage>["l"], keys: (keyof typeof docText)[]) =>
  keys.map((key) => <th key={key}>{l.trans(docText[key])}</th>);
