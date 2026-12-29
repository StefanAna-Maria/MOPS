import { prisma } from "./prisma.js";
import { deleteUserUploads } from "./uploads.js";

/** The kinds of emailed codes; their rows are named after the address, not linked to the user. */
const CODE_TYPES = ["email-verification", "forget-password", "sign-in", "change-email"];

/**
 * US-12 (CA-12.1) & US-21: removes an account and everything it holds, for good. Deleting the user also deletes,
 * through the database's cascades, the sessions, the password, the profile, the user's company membership, the user's
 * documents with their products, the uploaded files' records with their readings and the user's categories.
 * If the user belonged to a company:
 * - when no other members remain, the company itself (with any remaining invitations/data) is deleted;
 * - when other members remain and no administrator is left, the oldest remaining member is promoted to ADMIN so the
 *   company and colleagues' documents stay intact.
 * Two things are not linked to the user and are removed here: the emailed codes and the uploaded photos/PDFs on disk.
 */
export async function deleteAccount(user: { id: string; email: string }) {
  await prisma.$transaction(async (tx) => {
    const membership = await tx.companyMember.findUnique({
      where: { userId: user.id },
      select: { companyId: true },
    });

    await tx.verification.deleteMany({
      where: { identifier: { in: CODE_TYPES.map((type) => `${type}-otp-${user.email}`) } },
    });

    await tx.user.delete({ where: { id: user.id } });

    if (membership) {
      const remaining = await tx.companyMember.findMany({
        where: { companyId: membership.companyId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      if (remaining.length === 0) {
        await tx.company.delete({ where: { id: membership.companyId } });
      } else if (!remaining.some((member) => member.role === "ADMIN")) {
        await tx.companyMember.update({
          where: { id: remaining[0].id },
          data: { role: "ADMIN" },
        });
      }
    }
  });
  // After the database: if removing the files fails, the account is already gone and nobody can reach them.
  await deleteUserUploads(user.id).catch((error) => {
    console.error(`Could not remove the uploaded files of deleted user ${user.id}`, error);
  });
}
