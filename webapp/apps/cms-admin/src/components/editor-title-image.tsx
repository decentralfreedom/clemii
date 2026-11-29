// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The title image, above the headline, as Ghost's editor holds a feature image
// (TryGhost/Ghost clients/admin/src/editor/feature-image.tsx, image-field.tsx,
// variant "bar"): without one, an "Add title image" strip that takes a click or
// a dropped file; with one, the image at full width, Remove on hover, and its
// alt text on the line below. The website shows it above the article and as
// the article's preview in Google and when shared.
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import { toast } from "sonner";
import { getListMediaQueryKey, uploadMedia, useListMedia, type Media } from "@/api/cms.generated";
import { CmsError } from "@/api/fetcher";
import { LoadingIndicator } from "@/components/ui/loading-indicator";
import { cn } from "@/lib/utils";

/** Open Graph's 1200x630, as the article contract requires (@clemii/article titleImageSize). */
const size = { width: 1200, height: 630 };
const fits = (item: Media) => item.width >= size.width && Math.abs(item.width / item.height - size.width / size.height) <= 0.02;
const accepted = ["image/png", "image/jpeg", "image/webp"];

/** A lowercase, dash-separated name the CMS accepts, keeping the extension. */
function mediaName(file: File) {
  const extension = file.type === "image/jpeg" ? "jpg" : file.type === "image/webp" ? "webp" : "png";
  const base = file.name.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "title-image";
  return `${base}.${extension}`;
}

export function EditorTitleImage({ postId, slug, image, alt, onChange }: {
  postId: string; slug: string;
  /** media/<slug>/<name>, or empty for none. */
  image: string;
  alt: string;
  onChange: (patch: { image?: string; imageAlt?: string }) => void;
}) {
  const queryClient = useQueryClient();
  const media = useListMedia(postId);
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const items: Media[] = media.data?.data && "media" in media.data.data ? media.data.data.media : [];
  const current = image ? items.find((item) => `media/${slug}/${item.name}` === image) : undefined;

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (!accepted.includes(file.type)) { toast.error("A title image is a PNG, JPEG or WebP file."); return; }
    setUploading(true);
    try {
      const uploaded = (await uploadMedia(postId, mediaName(file), file, { headers: { "Content-Type": file.type } })).data as Media;
      await queryClient.invalidateQueries({ queryKey: getListMediaQueryKey(postId) });
      onChange({ image: `media/${slug}/${uploaded.name}` });
    } catch (error) {
      toast.error(error instanceof CmsError ? error.message : "The upload failed.");
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    void upload(event.dataTransfer.files[0]);
  };
  const picker = <input ref={input} type="file" accept={accepted.join(",")} hidden aria-label="Add title image" onChange={(event) => void upload(event.target.files?.[0])} />;

  if (!current) {
    return (
      <div
        className="mb-4 flex h-14 items-center" data-testid="editor-title-image"
        onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); setDragging(true); }}
        onDragLeave={() => setDragging(false)} onDrop={drop}
      >
        <button
          type="button" disabled={uploading} onClick={() => input.current?.click()}
          className={cn(
            "group/add -ml-3 inline-flex h-(--control-height) items-center gap-2 rounded-full px-3 text-base font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none",
            dragging && "bg-accent text-foreground",
          )}
        >
          {uploading ? <LoadingIndicator size="sm" /> : <><Plus className="size-4" />Add title image</>}
        </button>
        {picker}
      </div>
    );
  }

  return (
    <figure className="mb-8 flex flex-col gap-2" data-testid="editor-title-image">
      <div className="group relative" onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); }} onDrop={drop}>
        <img
          src={`/v1/media/${current.sha256}`} alt={alt} role={alt ? "img" : "presentation"} width={current.width} height={current.height}
          className={cn("block h-auto w-full", uploading && "opacity-60")}
        />
        {uploading && <div className="absolute inset-0 flex items-center justify-center bg-background/60"><LoadingIndicator size="sm" /></div>}
        <div className="absolute top-3 right-3 flex gap-1.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 max-sm:opacity-100">
          <button
            type="button" aria-label="Remove title image" disabled={uploading} onClick={() => onChange({ image: "" })}
            className="flex size-8 items-center justify-center rounded-md bg-black/60 text-white backdrop-blur-sm hover:bg-black/80 [&_svg]:size-4"
          >
            <Trash2 />
          </button>
        </div>
        {picker}
      </div>
      {!fits(current) && (
        <p role="alert" className="text-sm text-destructive">
          {current.width}×{current.height}: a title image is {size.width}×{size.height} or larger in that shape.
        </p>
      )}
      <input
        aria-label="Alt text for title image" placeholder="Add alt text to the title image" maxLength={160} value={alt}
        onChange={(event) => onChange({ imageAlt: event.target.value })}
        className="w-full border-0 bg-transparent p-0 font-sans text-base leading-6 text-text-secondary outline-none placeholder:text-muted-foreground"
      />
    </figure>
  );
}
