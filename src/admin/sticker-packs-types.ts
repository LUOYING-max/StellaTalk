export interface AdminStickerPack {
  id: string;
  source?: "builtin" | "uploaded";
  name: string;
  description: string;
  status: "draft" | "published" | "withdrawn";
  revision: number;
  itemCount: number;
  byteSize: number;
  coverUrl: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface AdminStickerPackItem {
  id: string;
  name: string;
  tags: string[];
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
  sha256: string;
  url: string | null;
}
export interface AdminStickerPackDetail {
  pack: AdminStickerPack;
  items: AdminStickerPackItem[];
}
export interface AdminStickerPackPage {
  items: AdminStickerPack[];
  total: number;
  page: number;
  size: number;
}
export interface AdminStickerPackInput {
  name: string;
  description: string;
  revision?: number;
}
export interface AdminStickerUpload {
  clientId: string;
  name: string;
  tags: string[];
  dataUrl: string;
  revision: number;
}
