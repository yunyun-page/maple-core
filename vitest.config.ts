import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(process.cwd(), "src"),
    },
  },
  test: {
    environment: "node",
    // 워커 재사용으로 파일당 격리 제거(전역 상태 격리 로컬 전수 검증 완료): CI ~0.8~1.3s 절감
    isolate: false,
  },
});
