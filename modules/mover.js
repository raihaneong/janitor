// Move a source directory into a destination directory without losing
// its directory structure or metadata.
//
// Recursively count regular files in each source directory. If a directory
// contains more than 1000 files recursively, create a temporary ZIP,
// transfer it to the destination, verify the transfer, and extract it there.
// Otherwise, move the directory directly.
//
// The operation must support existing destination folders, symlinks, hidden
// files, and rollback or clear error reporting when any step fails.