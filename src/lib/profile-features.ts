export function validateProfileDescription(description: string) {
  if (description.length > 300) throw new Error("La descripción admite hasta 300 caracteres.");
}
export function validateProfilePhoto(file: { type: string; size: number }) {
  if (!file.type.startsWith("image/")) throw new Error("Selecciona una foto.");
  if (file.size > 5 * 1024 * 1024) throw new Error("La foto no puede superar 5 MB.");
}