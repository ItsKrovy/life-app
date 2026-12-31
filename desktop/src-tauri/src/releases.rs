use semver::Version;
use serde_json::Value;

pub const RELEASE_API: &str = "https://api.github.com/repos/its-adiya/life-app/releases";

pub fn latest_manifest(releases: &[Value]) -> Option<(Version, u64)> {
    releases
        .iter()
        .filter_map(|release| {
            if release["draft"].as_bool() != Some(false)
                || release["prerelease"].as_bool() != Some(false)
            {
                return None;
            }
            let version =
                Version::parse(release["tag_name"].as_str()?.strip_prefix("desktop-v")?).ok()?;
            if !version.pre.is_empty() || !version.build.is_empty() {
                return None;
            }
            let asset = release["assets"]
                .as_array()?
                .iter()
                .find(|asset| asset["name"] == "latest.json")?["id"]
                .as_u64()?;
            Some((version, asset))
        })
        .max_by(|a, b| a.0.cmp(&b.0))
}

// Old clients require the original manifest URL. New clients only need its
// asset ID and can download directly without depending on an owner redirect.
pub fn canonical_release_asset(url: &url::Url) -> Option<url::Url> {
    if url.scheme() != "https"
        || url.host_str() != Some("api.github.com")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.port().is_some()
    {
        return None;
    }
    let id = [
        "/repos/its-adiya/life-app/releases/assets/",
        "/repos/ItsKrovy/life-app/releases/assets/",
        "/repos/adiyakhuu67/life-app/releases/assets/",
    ]
    .into_iter()
    .find_map(|prefix| url.path().strip_prefix(prefix))?;
    if !id.bytes().all(|b| b.is_ascii_digit()) || id.parse::<u64>().ok()? == 0 {
        return None;
    }
    url::Url::parse(&format!("{RELEASE_API}/assets/{id}")).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn release(tag: &str, id: u64) -> Value {
        json!({"tag_name":tag,"draft":false,"prerelease":false,"assets":[{"name":"latest.json","id":id}]})
    }
    #[test]
    fn desktop_versions_are_independent_of_android_and_release_order() {
        let mut draft = release("desktop-v99.0.0", 99);
        draft["draft"] = json!(true);
        let values = vec![
            release("android-v9.0.0", 9),
            release("desktop-v1.0.9", 1),
            draft,
            release("desktop-v1.0.10", 2),
            release("desktop-v2.0.0-beta.1", 3),
        ];
        assert_eq!(
            latest_manifest(&values),
            Some((Version::parse("1.0.10").unwrap(), 2))
        );
    }
    #[test]
    fn old_and_new_manifests_download_from_the_current_repository() {
        let canonical = "https://api.github.com/repos/its-adiya/life-app/releases/assets/123";
        for owner in ["its-adiya", "ItsKrovy", "adiyakhuu67"] {
            let url = url::Url::parse(&format!(
                "https://api.github.com/repos/{owner}/life-app/releases/assets/123"
            ))
            .unwrap();
            assert_eq!(canonical_release_asset(&url).unwrap().as_str(), canonical);
        }
    }

    #[test]
    fn tokens_are_never_sent_to_manifest_selected_external_hosts() {
        for bad in [
            "http://api.github.com/repos/its-adiya/life-app/releases/assets/1",
            "https://user@api.github.com/repos/its-adiya/life-app/releases/assets/1",
            "https://api.github.com:8443/repos/its-adiya/life-app/releases/assets/1",
            "https://api.github.com/repos/its-adiya/life-app/releases/assets/1#fragment",
            "https://api.github.com/repos/its-adiya/life-app/releases/assets/",
            "https://api.github.com/repos/its-adiya/life-app/releases/assets/0",
            "https://api.github.com/repos/its-adiya/life-app/releases/assets/+1",
            "https://api.github.com/repos/its-adiya/life-app/releases/assets/1%2F2",
            "https://api.github.com/repos/other/life-app/releases/assets/123",
            "https://api.github.com/repos/its-adiya/life-app/releases/assets/123/extra",
            "https://api.github.com/repos/its-adiya/life-app/releases/assets/123?token=abc",
            "https://evil.test/a.exe",
            "https://api.github.com/repos/other/repo/releases/assets/1",
            "https://api.github.com/repos/adiyakhuu67/life-app/releases/assets/1?token=abc",
            "https://api.github.com:443/repos/adiyakhuu67/life-app/releases/assets/../../other",
        ] {
            assert!(canonical_release_asset(&url::Url::parse(bad).unwrap()).is_none());
        }
    }
}
