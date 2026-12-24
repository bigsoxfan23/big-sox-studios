import { defineCollection, z } from 'astro:content';
import { quietGlob } from './lib/quiet-loader.mjs';
import { checkUpdateFiles } from './lib/update-files.mjs';
const media=z.object({src:z.string(),alt:z.string()});
const projectsSchema=z.object({title:z.string(),slug:z.string(),category:z.string(),status:z.string(),summary:z.string(),heroMedia:media,gallery:z.array(media).optional(),updates:z.array(z.object({date:z.coerce.date(),text:z.string()})).optional(),learnings:z.array(z.string()).optional(),timeline:z.array(z.object({label:z.string(),date:z.coerce.date()})).optional()});
const projects=defineCollection({loader:quietGlob({label:'Projects',schema:projectsSchema,pattern:'**/*.{md,mdx}',base:'./src/content/projects'}),schema:projectsSchema});
const austinSchema=z.object({name:z.string(),neighborhood:z.string(),category:z.string(),occasion:z.array(z.string()),rating:z.number().min(1).max(5),review:z.string(),gregSarahNote:z.string().optional(),imagery:z.array(media).default([]),location:z.object({address:z.string().optional(),mapUrl:z.string().url().optional(),website:z.string().url().optional()}).optional(),list:z.enum(['favorite','tried-it'])});
const austin=defineCollection({loader:quietGlob({label:'Austin Favorites',schema:austinSchema,pattern:'**/*.{md,mdx}',base:'./src/content/austin'}),schema:austinSchema});
const newsletterSchema=z.object({title:z.string(),slug:z.string(),summary:z.string(),publishedDate:z.coerce.date(),cover:media.optional(),tags:z.array(z.string()).default([])});
const newsletter=defineCollection({loader:quietGlob({label:'Newsletter',schema:newsletterSchema,pattern:'**/*.{md,mdx}',base:'./src/content/newsletter'}),schema:newsletterSchema});
const agentsSchema=z.object({displayName:z.string(),role:z.string(),publicStatus:z.enum(['available','working','offline','unavailable']),shortDescription:z.string(),taskCategory:z.string().optional(),visual:z.object({accent:z.string().optional(),avatar:z.string().optional()}).optional()});
const agents=defineCollection({loader:quietGlob({label:'Agents',schema:agentsSchema,pattern:'**/*.{md,mdx}',base:'./src/content/agents'}),schema:agentsSchema});
// Studio Updates: raw files are checked before Astro parses them. IDs come from the
// filename only, so a stray slug field cannot make two entries collide.
const updatesSchema=z.object({title:z.string().trim().min(1).max(90),date:z.coerce.date(),status:z.enum(['Planned','In Progress','Completed']),summary:z.string().trim().min(1).max(320),projects:z.array(z.string()).nullish().transform((value)=>[...new Set(value??[])]),detail:z.string().max(2000).nullish().transform((value)=>value??'')}).strict();
const updates=defineCollection({loader:quietGlob({label:'Studio Updates',schema:updatesSchema,check:checkUpdateFiles,pattern:'*.md',base:'./src/content/updates',generateId:({entry}:{entry:string})=>entry.replace(/\.md$/,'')}),schema:updatesSchema});
export const collections={updates,projects,austin,newsletter,agents};
