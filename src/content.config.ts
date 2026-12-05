import { defineCollection, z } from "astro:content";
import { glob } from "astro/loaders";

// Astro 7 内容集合（Content Layer）配置
// 每个集合对应 src/content/<name>/ 目录，用 glob loader 加载

const postSchema = z.object({
  title: z.string(),
  date: z.coerce.date(),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  category: z.string().optional(),
});

export const collections = {
  blog: defineCollection({
    loader: glob({ pattern: "**/*.{md,mdx}", base: "./src/content/blog" }),
    schema: postSchema,
  }),
  xe: defineCollection({
    loader: glob({ pattern: "**/*.{md,mdx}", base: "./src/content/xe" }),
    schema: postSchema,
  }),
};