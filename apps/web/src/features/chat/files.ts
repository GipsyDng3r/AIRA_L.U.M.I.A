import type { Attachment } from "@/lib/types";

/** Adresse d'un fichier créé par ORIA, dans une conversation ou par une mission. */
export const fileUrl = (f: Attachment) =>
  f.mission_id ? `/missions/${f.mission_id}/files/${f.path!.split("/").map(encodeURIComponent).join("/")}` : `/documents/${f.id}/file`;
