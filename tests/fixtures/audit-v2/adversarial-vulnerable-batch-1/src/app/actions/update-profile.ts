"use server";

export async function updateProfile(formData: FormData) {
  const displayName = formData.get("displayName");

  await db.profile.update({
    where: { id: String(formData.get("profileId")) },
    data: { displayName },
  });
}
