import { NextRequest, NextResponse } from "next/server"
import { requireAdmin } from "@/lib/supabase/require-admin"
import { DOCUMENTS_BUCKET, UPLOAD_PREFIX, getDocumentByType, getDocumentUrl, isUploadedPath } from "@/lib/documents"

/*
 * Uploads happen in two steps so the file itself never passes through a Vercel
 * function (Vercel rejects request bodies over ~4.5 MB with "Request Entity Too Large"):
 *
 *   1. POST  { documentType, fileName, fileType, fileSize }
 *        → validates and returns a one-time signed upload URL token for a new path.
 *      The browser then uploads the file straight to Supabase Storage with that token.
 *   2. PUT   { documentType, filePath, fileName, fileSize }
 *        → checks the file is in Storage, saves the documents row, removes the old file.
 */

const ALLOWED_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
}

const MAX_SIZE = 50 * 1024 * 1024

export async function POST(request: NextRequest) {
  const auth = await requireAdmin()
  if ("error" in auth) return auth.error
  const { supabase } = auth

  try {
    const { documentType, fileType, fileSize } = await request.json()

    if (typeof documentType !== "string" || !getDocumentByType(documentType)) {
      return NextResponse.json({ error: "Unknown document type" }, { status: 400 })
    }

    const ext = typeof fileType === "string" ? ALLOWED_TYPES[fileType] : undefined
    if (!ext) {
      return NextResponse.json({ error: "Only PDF, DOC and DOCX files are allowed" }, { status: 400 })
    }

    if (typeof fileSize !== "number" || fileSize <= 0 || fileSize > MAX_SIZE) {
      return NextResponse.json({ error: "File size exceeds 50MB limit" }, { status: 400 })
    }

    // A new, unique path per upload, so browsers and the CDN never serve a stale copy.
    const filePath = `${UPLOAD_PREFIX}${documentType}/${Date.now()}.${ext}`

    const { data, error } = await supabase.storage.from(DOCUMENTS_BUCKET).createSignedUploadUrl(filePath)
    if (error || !data) {
      console.error("Signed upload URL failed:", error?.message)
      return NextResponse.json({ error: error?.message || "Failed to prepare upload" }, { status: 500 })
    }

    return NextResponse.json({ filePath, token: data.token })
  } catch (error) {
    console.error("Document upload prepare error:", error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to prepare upload" },
      { status: 500 },
    )
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireAdmin()
  if ("error" in auth) return auth.error
  const { supabase } = auth

  try {
    const { documentType, filePath, fileName, fileSize } = await request.json()

    const entry = typeof documentType === "string" ? getDocumentByType(documentType) : undefined
    if (!entry) {
      return NextResponse.json({ error: "Unknown document type" }, { status: 400 })
    }

    // Only accept a path of the shape step 1 hands out for this document type.
    const folder = `${UPLOAD_PREFIX}${documentType}`
    const name = typeof filePath === "string" && filePath.startsWith(`${folder}/`) ? filePath.slice(folder.length + 1) : ""
    if (!/^\d+\.(pdf|doc|docx)$/.test(name)) {
      return NextResponse.json({ error: "Invalid file path" }, { status: 400 })
    }

    // Make sure the browser upload actually landed.
    // The bucket is public, so a HEAD on the public URL works regardless of storage read policies.
    const check = await fetch(getDocumentUrl(entry, filePath), { method: "HEAD", cache: "no-store" })
    if (!check.ok) {
      return NextResponse.json({ error: "Uploaded file not found in storage" }, { status: 400 })
    }

    const { data: existing } = await supabase
      .from("documents")
      .select("file_path")
      .eq("document_type", documentType)
      .maybeSingle()

    const { error: dbError } = await supabase.from("documents").upsert(
      {
        document_type: documentType,
        file_name: typeof fileName === "string" && fileName ? fileName : name,
        file_path: filePath,
        file_size: typeof fileSize === "number" ? fileSize : 0,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "document_type" },
    )

    if (dbError) {
      console.error("Document record save failed:", dbError.message)
      // Don't leave an orphaned file behind.
      await supabase.storage.from(DOCUMENTS_BUCKET).remove([filePath])
      return NextResponse.json({ error: dbError.message || "Failed to save document record" }, { status: 500 })
    }

    // Only now that the new file is live, remove the previously uploaded one.
    if (existing?.file_path && existing.file_path !== filePath && isUploadedPath(existing.file_path)) {
      await supabase.storage.from(DOCUMENTS_BUCKET).remove([existing.file_path])
    }

    return NextResponse.json({ success: true, filePath, url: getDocumentUrl(entry, filePath) })
  } catch (error) {
    console.error("Document upload finalize error:", error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to save document" },
      { status: 500 },
    )
  }
}
