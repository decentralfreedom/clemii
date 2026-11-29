// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The post's title image: one of its own images, shown above
// the article on the website and as its preview in Google and when shared.
// Without one the website draws a cover from the title for previews and cards.
import { useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { getListMediaQueryKey, uploadMedia, useListMedia, type Media } from "@/api/cms.generated";
import { CmsError } from "@/api/fetcher";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** Open Graph's 1200x630, as the article contract requires (@clemii/article titleImageSize). */
const size = { width: 1200, height: 630 };
const fits = (item: Media) => item.width >= size.width && Math.abs(item.width / item.height - size.width / size.height) <= 0.02;
const none = "none";

/** A lowercase, dash-separated name the CMS accepts, keeping the extension. */
function mediaName(file: File) {
  const extension = file.type === "image/jpeg" ? "jpg" : file.type === "image/webp" ? "webp" : "png";
  const base = file.name.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "title-image";
  return `${base}.${extension}`;
}

export function PostTitleImage({ postId, slug, image, onChange, disabled }: {
  postId: string;
  slug: string;
  /** media/<slug>/<name>, or empty for none. */
  image: string;
  onChange: (image: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const media = useListMedia(postId);
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const items: Media[] = media.data?.data && "media" in media.data.data ? media.data.data.media : [];
  const name = image.replace(`media/${slug}/`, "");
  const current = image ? items.find((item) => item.name === name) : undefined;

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const uploaded = (await uploadMedia(postId, mediaName(file), file, { headers: { "Content-Type": file.type } })).data as Media;
      await queryClient.invalidateQueries({ queryKey: getListMediaQueryKey(postId) });
      onChange(`media/${slug}/${uploaded.name}`);
    } catch (error) {
      toast.error(error instanceof CmsError ? error.message : "The upload failed.");
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="flex flex-col gap-2" data-testid="title-image">
      <Label htmlFor={`${id}-pick`}>Title image</Label>
      {current ? (
        <img
          src={`/v1/media/${current.sha256}`} alt="" width={current.width} height={current.height}
          className="aspect-[1200/630] w-full rounded-md border border-border object-cover"
        />
      ) : image ? (
        <p className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive">{name} is not one of this post&apos;s images.</p>
      ) : (
        <button
          type="button" disabled={disabled || uploading} onClick={() => input.current?.click()}
          className="flex aspect-[1200/630] w-full flex-col items-center justify-center gap-1.5 rounded-md border border-dashed border-border text-sm text-text-secondary hover:border-foreground/30 hover:text-foreground disabled:pointer-events-none disabled:opacity-60"
        >
          <ImagePlus className="size-5" />
          {uploading ? "Uploading…" : "Upload a title image"}
        </button>
      )}
      {current && !fits(current) && (
        <p className="text-sm text-destructive">{current.width}×{current.height}: a title image is {size.width}×{size.height} or larger in that shape.</p>
      )}
      <div className="flex items-center gap-2">
        <Select value={image ? name : none} onValueChange={(value) => onChange(value === none ? "" : `media/${slug}/${value}`)} disabled={disabled}>
          <SelectTrigger id={`${id}-pick`} className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={none}>None: a cover drawn from the title</SelectItem>
            {items.map((item) => (
              <SelectItem key={item.id} value={item.name}>{item.name} ({item.width}×{item.height}{fits(item) ? "" : ", wrong shape"})</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {image && (
          <Button variant="outline" size="icon" aria-label="Remove the title image" disabled={disabled} onClick={() => onChange("")}><Trash2 /></Button>
        )}
      </div>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(event) => void upload(event.target.files?.[0])} />
      <p className="text-sm text-text-secondary">
        {size.width}×{size.height} or larger in that shape. Shown above the article, in the blog and in Google; without one, previews show a cover drawn from the title.
      </p>
    </div>
  );
}
