use std::collections::BTreeMap;
use std::ffi::OsString;
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{Read, Write};
#[cfg(target_os = "linux")]
use std::os::fd::AsRawFd;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use tempfile::Builder;
use xattr::FileExt;

pub(crate) const MAX_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
struct Identity {
    dev: u64,
    ino: u64,
    mode: u32,
    uid: u32,
    gid: u32,
    links: u64,
    mtime: i64,
    mtime_nsec: i64,
    ctime: i64,
    ctime_nsec: i64,
}

impl From<&Metadata> for Identity {
    fn from(m: &Metadata) -> Self {
        Self {
            dev: m.dev(),
            ino: m.ino(),
            mode: m.mode(),
            uid: m.uid(),
            gid: m.gid(),
            links: m.nlink(),
            mtime: m.mtime(),
            mtime_nsec: m.mtime_nsec(),
            ctime: m.ctime(),
            ctime_nsec: m.ctime_nsec(),
        }
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedFile {
    pub path: String,
    pub target: String,
    pub content: String,
    pub syntax: Option<&'static str>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub backup: Option<String>,
}

pub struct FileSession {
    path: PathBuf,
    target: PathBuf,
    identity: Identity,
    content: String,
    syntax: Option<&'static str>,
    backups: Vec<Backup>,
}

struct Backup {
    path: PathBuf,
    identity: Identity,
}

// LOCAL macOS DEV PATCH (not for release): macOS has no O_PATH or /proc/self/fd.
// Off Linux we open for reading non-blocking (so a FIFO cannot hang) and reopen
// by real path; the identity checks after each reopen still detect a swapped file.
#[cfg(target_os = "linux")]
const PATH_ONLY: libc::c_int = libc::O_PATH;
#[cfg(not(target_os = "linux"))]
const PATH_ONLY: libc::c_int = libc::O_NONBLOCK;

#[cfg(target_os = "linux")]
fn fd_path(file: &File, _fallback: &Path) -> PathBuf {
    PathBuf::from(format!("/proc/self/fd/{}", file.as_raw_fd()))
}
#[cfg(not(target_os = "linux"))]
fn fd_path(_file: &File, fallback: &Path) -> PathBuf {
    fallback.to_path_buf()
}

pub(crate) fn open_regular(path: &Path) -> Result<(File, Metadata), String> {
    let handle = OpenOptions::new()
        .read(true)
        .custom_flags(PATH_ONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(path)
        .map_err(|e| format!("Cannot open {}: {e}", path.display()))?;
    let metadata = handle
        .metadata()
        .map_err(|e| format!("Cannot inspect file: {e}"))?;
    if !metadata.is_file() {
        return Err("Only regular files can be edited.".into());
    }
    if metadata.len() > MAX_BYTES {
        return Err(format!("File exceeds the {MAX_BYTES}-byte editing limit."));
    }
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NONBLOCK)
        .open(fd_path(&handle, path))
        .map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
    let opened = file
        .metadata()
        .map_err(|e| format!("Cannot inspect file: {e}"))?;
    if Identity::from(&opened) != Identity::from(&metadata) {
        return Err("File changed while opening; try again.".into());
    }
    Ok((file, metadata))
}

fn read_bounded(file: &File) -> Result<String, String> {
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Cannot read file: {e}"))?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(format!("File exceeds the {MAX_BYTES}-byte editing limit."));
    }
    if bytes.contains(&0) {
        return Err("Binary files cannot be edited.".into());
    }
    String::from_utf8(bytes).map_err(|_| "File is not valid UTF-8.".to_string())
}

fn attributes(file: &File) -> Result<BTreeMap<OsString, Vec<u8>>, String> {
    let mut result = BTreeMap::new();
    for name in file
        .list_xattr()
        .map_err(|e| format!("Cannot inspect file attributes: {e}"))?
    {
        let value = file
            .get_xattr(&name)
            .map_err(|e| format!("Cannot read file attribute: {e}"))?
            .ok_or("A file attribute disappeared while saving.")?;
        result.insert(name, value);
    }
    Ok(result)
}

fn check_directory_safety(metadata: &Metadata) -> Result<(), String> {
    let uid = unsafe { libc::geteuid() };
    if metadata.uid() != uid && metadata.uid() != 0 {
        return Err("Cannot safely save in a directory owned by another user.".into());
    }
    if metadata.mode() & 0o022 != 0 && metadata.mode() & 0o1000 == 0 {
        return Err(
            "Cannot safely save in a shared writable directory without the sticky bit.".into(),
        );
    }
    Ok(())
}

// macOS: refuse any BSD file flags (uchg, hidden, compressed, ...), mirroring the
// Linux rule that only the harmless extent flag may be present.
#[cfg(target_os = "macos")]
fn check_inode_flags(file: &File) -> Result<(), String> {
    use std::os::macos::fs::MetadataExt as _;
    let metadata = file
        .metadata()
        .map_err(|e| format!("Cannot inspect filesystem flags safely: {e}"))?;
    if metadata.st_flags() != 0 {
        return Err("Cannot safely preserve this file's filesystem flags.".into());
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn check_inode_flags(file: &File) -> Result<(), String> {
    let mut flags: libc::c_long = 0;
    let result = unsafe { libc::ioctl(file.as_raw_fd(), libc::FS_IOC_GETFLAGS, &mut flags) };
    if result != 0 {
        return Err(format!(
            "Cannot inspect filesystem flags safely: {}",
            std::io::Error::last_os_error()
        ));
    }
    const FS_EXTENT_FL: libc::c_long = 0x0008_0000;
    if flags & !FS_EXTENT_FL != 0 {
        return Err("Cannot safely preserve this file's filesystem flags.".into());
    }
    Ok(())
}

impl FileSession {
    pub fn open(path: String) -> Result<(Self, OpenedFile), String> {
        let path = PathBuf::from(path);
        if !path.is_absolute() {
            return Err("The file path must be absolute.".into());
        }

        let target = fs::canonicalize(&path)
            .map_err(|e| format!("Cannot resolve {}: {e}", path.display()))?;
        let (file, before) = open_regular(&target)?;
        let content = read_bounded(&file)?;
        let after = file
            .metadata()
            .map_err(|e| format!("Cannot inspect file: {e}"))?;
        if Identity::from(&before) != Identity::from(&after)
            || fs::canonicalize(&path).ok().as_ref() != Some(&target)
            || fs::metadata(&target).map(|m| Identity::from(&m)).ok()
                != Some(Identity::from(&after))
        {
            return Err("File changed while opening; try again.".into());
        }
        let path_str = path
            .to_str()
            .ok_or("The path is not valid UTF-8.")?
            .to_owned();
        let target_str = target
            .to_str()
            .ok_or("The resolved path is not valid UTF-8.")?
            .to_owned();
        let syntax = Self::syntax_for(&path).or_else(|| Self::syntax_for(&target));
        let view = OpenedFile {
            path: path_str,
            target: target_str,
            content: content.clone(),
            syntax,
        };
        Ok((
            Self {
                path,
                target,
                identity: Identity::from(&after),
                content,
                syntax,
                backups: Vec::new(),
            },
            view,
        ))
    }

    fn check_current(&self) -> Result<File, String> {
        if fs::canonicalize(&self.path).ok().as_ref() != Some(&self.target) {
            return Err("The path or symlink target changed. Reload before saving.".into());
        }
        let (file, meta) = open_regular(&self.target)?;
        if Identity::from(&meta) != self.identity || read_bounded(&file)? != self.content {
            return Err(
                "The file changed on disk. Reload before saving; your edits have not been saved."
                    .into(),
            );
        }
        let after = file
            .metadata()
            .map_err(|e| format!("Cannot inspect file: {e}"))?;
        if Identity::from(&after) != self.identity {
            return Err("The file changed while checking it. Reload before saving.".into());
        }
        Ok(file)
    }

    pub fn validate(&self, content: &str) -> Result<(), String> {
        if content.len() as u64 > MAX_BYTES || content.contains('\0') {
            return Err("The edited content is too large or contains a NUL byte.".into());
        }
        match self.syntax {
            Some("JSON") => serde_json::from_str::<serde_json::Value>(content)
                .map(|_| ())
                .map_err(|e| format!("Invalid JSON: {e}")),
            Some("TOML") => content
                .parse::<toml_edit::DocumentMut>()
                .map(|_| ())
                .map_err(|e| format!("Invalid TOML: {e}")),
            _ => Err("Syntax validation is not available for this file.".into()),
        }
    }

    pub fn save(
        &mut self,
        content: &str,
        backup: bool,
        validate: bool,
    ) -> Result<SaveResult, String> {
        if validate {
            self.validate(content)?;
        }
        if content.len() as u64 > MAX_BYTES || content.contains('\0') {
            return Err("The edited content is too large or contains a NUL byte.".into());
        }

        let original = self.check_current()?;
        if content == self.content {
            return Ok(SaveResult { backup: None });
        }
        if self.identity.links != 1 {
            return Err("Cannot safely replace a file with multiple hard links.".into());
        }
        check_inode_flags(&original)?;
        let writable = OpenOptions::new()
            .write(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(fd_path(&original, &self.target))
            .map_err(|e| format!("Cannot write {}: {e}", self.target.display()))?;
        if Identity::from(
            &writable
                .metadata()
                .map_err(|e| format!("Cannot inspect file: {e}"))?,
        ) != self.identity
        {
            return Err("The file changed while preparing to save.".into());
        }
        let parent = self
            .target
            .parent()
            .ok_or("File has no parent directory.")?;
        let directory =
            File::open(parent).map_err(|e| format!("Cannot open the target directory: {e}"))?;
        let directory_meta = directory
            .metadata()
            .map_err(|e| format!("Cannot inspect the target directory: {e}"))?;
        if !directory_meta.is_dir() {
            return Err("The target parent is not a directory.".into());
        }
        check_directory_safety(&directory_meta)?;
        // Anchor temporary files and the final rename to the opened directory,
        // even if its path is moved while the save is in progress.
        let directory_path = fd_path(&directory, parent);
        let check_directory = || -> Result<(), String> {
            let current = fs::metadata(parent)
                .map_err(|e| format!("Cannot inspect target directory: {e}"))?;
            if current.dev() != directory_meta.dev() || current.ino() != directory_meta.ino() {
                return Err("The target directory changed while saving.".into());
            }
            check_directory_safety(&current)?;
            Ok(())
        };
        check_directory()?;
        let mut temp = Builder::new()
            .prefix(".dottinker-stage-")
            .tempfile_in(&directory_path)
            .map_err(|e| {
                format!(
                    "Cannot create a temporary file in {}: {e}",
                    parent.display()
                )
            })?;
        let temp_meta = temp
            .as_file()
            .metadata()
            .map_err(|e| format!("Cannot inspect temporary file: {e}"))?;
        check_inode_flags(temp.as_file())?;
        if temp_meta.uid() != self.identity.uid || temp_meta.gid() != self.identity.gid {
            return Err("Cannot preserve the file owner and group safely.".into());
        }
        temp.write_all(content.as_bytes())
            .map_err(|e| format!("Cannot write temporary file: {e}"))?;
        temp.as_file()
            .set_permissions(fs::Permissions::from_mode(self.identity.mode & 0o7777))
            .map_err(|e| format!("Cannot preserve file permissions: {e}"))?;
        let original_attrs = attributes(&original)?;
        let temp_attrs = attributes(temp.as_file())?;
        for name in temp_attrs
            .keys()
            .filter(|name| !original_attrs.contains_key(*name))
        {
            temp.as_file()
                .remove_xattr(name)
                .map_err(|e| format!("Cannot remove inherited file attribute: {e}"))?;
        }
        for (name, value) in &original_attrs {
            if temp_attrs.get(name) != Some(value) {
                temp.as_file()
                    .set_xattr(name, value)
                    .map_err(|e| format!("Cannot preserve file attribute: {e}"))?;
            }
        }
        if attributes(temp.as_file())? != original_attrs
            || temp
                .as_file()
                .metadata()
                .map_err(|e| format!("Cannot inspect temporary file: {e}"))?
                .mode()
                & 0o7777
                != self.identity.mode & 0o7777
        {
            return Err("Cannot preserve the file's attributes and permissions.".into());
        }
        temp.as_file()
            .sync_all()
            .map_err(|e| format!("Cannot flush temporary file: {e}"))?;
        // Recheck after staging; this reduces, but cannot eliminate, the race
        // between the last check and replacement.
        self.check_current()?;

        let backup_path = if backup {
            let mut saved = Builder::new()
                .prefix(".dottinker-backup-")
                .tempfile_in(&directory_path)
                .map_err(|e| format!("Cannot create backup: {e}"))?;
            saved
                .write_all(self.content.as_bytes())
                .and_then(|_| saved.as_file().sync_all())
                .map_err(|e| format!("Cannot write backup: {e}"))?;
            saved
                .as_file()
                .set_permissions(fs::Permissions::from_mode(self.identity.mode & 0o600))
                .and_then(|_| saved.as_file().sync_all())
                .map_err(|e| format!("Cannot protect backup permissions: {e}"))?;
            let (file, kept_path) = saved
                .keep()
                .map_err(|e| format!("Cannot retain backup: {}", e.error))?;
            let path = parent.join(kept_path.file_name().ok_or("Backup has no file name.")?);
            let meta = file.metadata().map_err(|e| {
                format!(
                    "Backup retained at {}, but cannot inspect it: {e}",
                    path.display()
                )
            })?;
            self.backups.push(Backup {
                path: path.clone(),
                identity: Identity::from(&meta),
            });
            directory.sync_all().map_err(|e| {
                format!(
                    "Backup retained at {}, but its directory could not be synced: {e}",
                    path.display()
                )
            })?;
            Some(path)
        } else {
            None
        };
        if let Err(e) = self.check_current() {
            return Err(format!(
                "{e}{}",
                backup_path
                    .as_ref()
                    .map(|p| format!(" Backup retained at {}.", p.display()))
                    .unwrap_or_default()
            ));
        }
        if let Err(e) = check_directory() {
            return Err(format!(
                "{e}{}",
                backup_path
                    .as_ref()
                    .map(|p| format!(" Backup may remain at {}.", p.display()))
                    .unwrap_or_default()
            ));
        }
        let staged = temp
            .as_file()
            .metadata()
            .map_err(|e| format!("Cannot inspect staged file: {e}"))?;
        let file_name = self.target.file_name().ok_or("File has no name.")?;
        temp.persist(directory_path.join(file_name)).map_err(|e| {
            format!(
                "Cannot replace file: {}{}",
                e.error,
                backup_path
                    .as_ref()
                    .map(|p| format!(" Backup retained at {}.", p.display()))
                    .unwrap_or_default()
            )
        })?;
        let (file, metadata) = open_regular(&self.target)
            .map_err(|e| format!("File was replaced, but could not be reopened: {e}"))?;
        let saved_content = read_bounded(&file)
            .map_err(|e| format!("File was replaced, but could not be reread: {e}"))?;
        let after = file
            .metadata()
            .map_err(|e| format!("File was replaced, but could not be inspected: {e}"))?;
        if metadata.dev() != staged.dev()
            || metadata.ino() != staged.ino()
            || Identity::from(&metadata) != Identity::from(&after)
            || saved_content != content
            || fs::canonicalize(&self.path).ok().as_ref() != Some(&self.target)
            || check_directory().is_err()
        {
            return Err("File was replaced, but the result changed or moved before verification. Review the file and retained backup; your staged edits remain available.".into());
        }
        self.identity = Identity::from(&after);
        self.content = saved_content;
        directory
            .sync_all()
            .map_err(|e| format!("File was replaced, but syncing its directory failed: {e}"))?;
        Ok(SaveResult {
            backup: backup_path.map(|p| p.to_string_lossy().into_owned()),
        })
    }

    fn syntax_for(path: &Path) -> Option<&'static str> {
        let extension = path.extension()?.to_str()?;
        if extension.eq_ignore_ascii_case("json") {
            Some("JSON")
        } else if extension.eq_ignore_ascii_case("toml") {
            Some("TOML")
        } else {
            None
        }
    }

    pub fn backups(&self) -> Vec<String> {
        self.backups
            .iter()
            .map(|backup| backup.path.to_string_lossy().into_owned())
            .collect()
    }

    fn checked_backup(&self, path: &str) -> Result<(usize, File), String> {
        let index = self
            .backups
            .iter()
            .position(|backup| backup.path == Path::new(path))
            .ok_or("This backup was not created in the current editing session.")?;
        let backup = &self.backups[index];
        let (file, metadata) = open_regular(&backup.path)?;
        if Identity::from(&metadata) != backup.identity {
            return Err("The backup changed on disk; refusing to use it.".into());
        }
        Ok((index, file))
    }

    pub fn read_backup(&self, path: &str) -> Result<String, String> {
        let (index, file) = self.checked_backup(path)?;
        let content = read_bounded(&file)?;
        if Identity::from(
            &file
                .metadata()
                .map_err(|e| format!("Cannot inspect backup: {e}"))?,
        ) != self.backups[index].identity
        {
            return Err("The backup changed while reading it.".into());
        }
        Ok(content)
    }

    pub fn delete_backup(&mut self, path: &str) -> Result<(), String> {
        let (index, _) = self.checked_backup(path)?;
        let backup = &self.backups[index];
        let parent = backup
            .path
            .parent()
            .ok_or("Backup has no parent directory.")?;
        let directory =
            File::open(parent).map_err(|e| format!("Cannot open backup directory: {e}"))?;
        let metadata = directory
            .metadata()
            .map_err(|e| format!("Cannot inspect backup directory: {e}"))?;
        check_directory_safety(&metadata)?;
        let name = backup.path.file_name().ok_or("Backup has no file name.")?;
        let pinned = fd_path(&directory, parent).join(name);
        let (_, current) = open_regular(&pinned)?;
        if Identity::from(&current) != backup.identity {
            return Err("The backup changed on disk; refusing to remove it.".into());
        }
        fs::remove_file(pinned).map_err(|e| format!("Cannot remove backup: {e}"))?;
        self.backups.remove(index);
        directory
            .sync_all()
            .map_err(|e| format!("Backup was removed, but syncing its directory failed: {e}"))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    fn fixture(content: &str) -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config");
        fs::write(&path, content).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        (dir, path)
    }

    #[test]
    fn save_preserves_mode_and_creates_private_backup() {
        let (_dir, path) = fixture("one\r\n");
        let (mut session, opened) = FileSession::open(path.to_str().unwrap().into()).unwrap();
        assert_eq!(opened.content, "one\r\n");
        let result = session.save("two\r\n", true, false).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "two\r\n");
        let backup = result.backup.unwrap();
        assert_eq!(fs::read_to_string(&backup).unwrap(), "one\r\n");
        assert_eq!(fs::metadata(backup).unwrap().mode() & 0o777, 0o600);
        assert_eq!(fs::metadata(path).unwrap().mode() & 0o777, 0o600);
        assert!(session
            .save("two\r\n", true, false)
            .unwrap()
            .backup
            .is_none());
    }

    #[test]
    fn rejects_external_changes_without_overwriting() {
        let (_dir, path) = fixture("original");
        let (mut session, _) = FileSession::open(path.to_str().unwrap().into()).unwrap();
        fs::write(&path, "outside").unwrap();
        assert!(session.save("edit", true, false).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "outside");
    }

    #[test]
    fn preserves_symlink_and_rejects_retargeting_and_hardlinks() {
        let (dir, path) = fixture("original");
        let link = dir.path().join("link");
        symlink(&path, &link).unwrap();
        let (mut session, _) = FileSession::open(link.to_str().unwrap().into()).unwrap();
        session.save("edit", false, false).unwrap();
        assert!(fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink());
        let other = dir.path().join("other");
        fs::write(&other, "other").unwrap();
        fs::remove_file(&link).unwrap();
        symlink(&other, &link).unwrap();
        assert!(session.save("new", false, false).is_err());
        assert_eq!(fs::read_to_string(&other).unwrap(), "other");
        let hard = dir.path().join("hard");
        fs::hard_link(&path, &hard).unwrap();
        let (mut session, _) = FileSession::open(path.to_str().unwrap().into()).unwrap();
        assert!(session.save("new", false, false).is_err());
        assert_eq!(fs::read_to_string(hard).unwrap(), "edit");
    }

    #[test]
    fn rejects_binary_and_invalid_text() {
        let (_dir, path) = fixture("text");
        fs::write(&path, b"x\0y").unwrap();
        assert!(FileSession::open(path.to_str().unwrap().into()).is_err());
        fs::write(&path, [0xff]).unwrap();
        assert!(FileSession::open(path.to_str().unwrap().into()).is_err());
        fs::write(&path, vec![b'a'; MAX_BYTES as usize + 1]).unwrap();
        assert!(FileSession::open(path.to_str().unwrap().into()).is_err());
    }

    #[test]
    fn refuses_fifo_without_opening_it_for_reading() {
        use std::os::unix::ffi::OsStrExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pipe");
        let name = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
        assert!(FileSession::open(path.to_str().unwrap().into()).is_err());
    }

    #[test]
    fn no_op_save_does_not_replace_file_or_create_backup() {
        let (_dir, path) = fixture("\r\n  \r\n");
        let (mut session, _) = FileSession::open(path.to_str().unwrap().into()).unwrap();
        let before = fs::metadata(&path).unwrap();
        assert!(session
            .save("\r\n  \r\n", true, false)
            .unwrap()
            .backup
            .is_none());
        let after = fs::metadata(&path).unwrap();
        assert_eq!(before.ino(), after.ino());
        assert_eq!(before.mtime_nsec(), after.mtime_nsec());
        assert_eq!(fs::read(path).unwrap(), b"\r\n  \r\n");
    }

    #[test]
    fn read_only_file_is_not_replaced() {
        if unsafe { libc::geteuid() } == 0 {
            return;
        }
        let (_dir, path) = fixture("original");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o400)).unwrap();
        let (mut session, _) = FileSession::open(path.to_str().unwrap().into()).unwrap();
        assert!(session.save("changed", true, false).is_err());
        assert!(session.backups().is_empty());
        assert_eq!(fs::read_to_string(path).unwrap(), "original");
    }

    #[test]
    fn backup_can_be_staged_or_removed_only_when_unchanged() {
        let (_dir, path) = fixture("original");
        let (mut session, _) = FileSession::open(path.to_str().unwrap().into()).unwrap();
        let backup = session.save("edit", true, false).unwrap().backup.unwrap();
        assert_eq!(session.backups(), vec![backup.clone()]);
        assert_eq!(session.read_backup(&backup).unwrap(), "original");
        fs::write(&backup, "tampered").unwrap();
        assert!(session.read_backup(&backup).is_err());
        assert!(session.delete_backup(&backup).is_err());
        assert!(session.delete_backup(path.to_str().unwrap()).is_err());
        let next = session
            .save("another edit", true, false)
            .unwrap()
            .backup
            .unwrap();
        session.delete_backup(&next).unwrap();
        assert!(!Path::new(&next).exists());
        assert_eq!(fs::read_to_string(path).unwrap(), "another edit");
    }

    #[test]
    fn preserves_user_extended_attributes() {
        let (_dir, path) = fixture("original");
        let file = File::open(&path).unwrap();
        file.set_xattr("user.dotfile_test", b"value").unwrap();
        let (mut session, _) = FileSession::open(path.to_str().unwrap().into()).unwrap();
        session.save("edit", false, false).unwrap();
        assert_eq!(
            File::open(path)
                .unwrap()
                .get_xattr("user.dotfile_test")
                .unwrap(),
            Some(b"value".to_vec())
        );
    }

    #[test]
    fn refuses_unsafe_shared_directory() {
        let (dir, path) = fixture("original");
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o777)).unwrap();
        let (mut session, _) = FileSession::open(path.to_str().unwrap().into()).unwrap();
        assert!(session.save("changed", true, false).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "original");
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o700)).unwrap();
    }

    #[test]
    fn validates_json_and_toml_without_writing() {
        let dir = tempfile::tempdir().unwrap();
        let json = dir.path().join("settings.json");
        fs::write(&json, "{}").unwrap();
        let (mut session, opened) = FileSession::open(json.to_str().unwrap().into()).unwrap();
        assert_eq!(opened.syntax, Some("JSON"));
        assert!(session.validate("{\"ok\": true}").is_ok());
        assert!(session.validate("{").is_err());
        assert!(session.save("{", true, true).is_err());
        assert!(session.backups().is_empty());
        assert_eq!(fs::read_to_string(json).unwrap(), "{}");
        let toml = dir.path().join("settings.toml");
        fs::write(&toml, "[font]\nsize = 11.0\n").unwrap();
        let (session, opened) = FileSession::open(toml.to_str().unwrap().into()).unwrap();
        assert_eq!(opened.syntax, Some("TOML"));
        assert!(session.validate("[font]\nsize = 12.0\n").is_ok());
        assert!(session.validate("[font\n").is_err());
    }
}
