export const maxUpload = 4_000_000;
export const imageTypes = ["image/jpeg", "image/png", "image/webp"];

export const maxHtml = 500_000;
export function fileProblem(file: File, imageOnly: boolean) {
  if (!file.size) return "That file is empty.";
  if (!imageOnly && /\.html?$/i.test(file.name))
    return file.size > maxHtml ? "Choose HTML up to 500 KB." : "";
  if (!imageTypes.includes(file.type)) return "Choose a JPG, PNG or WebP image.";
  return file.size > maxUpload ? "Choose an image up to 4 MB." : "";
}
