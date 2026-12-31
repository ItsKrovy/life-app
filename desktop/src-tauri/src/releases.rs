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

pub fn is_release_asset(url: &url::Url) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some("api.github.com")
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.port().is_none()
        && [
            "/repos/its-adiya/life-app/releases/assets/",
            "/repos/ItsKrovy/life-app/releases/assets/",
            "/repos/adiyakhuu67/life-app/releases/assets/",
        ]
        .into_iter()
        .any(|prefix| {
            url.path()
                .strip_prefix(prefix)
                .is_some_and(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
        })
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
    fn tokens_are_never_sent_to_manifest_selected_external_hosts() {
        assert!(is_release_asset(
            &url::Url::parse(&format!("{RELEASE_API}/assets/123")).unwrap()
        ));
        assert!(is_release_asset(
            &url::Url::parse(
                "https://api.github.com/repos/adiyakhuu67/life-app/releases/assets/123"
            )
            .unwrap()
        ));
        assert!(is_release_asset(
            &url::Url::parse("https://api.github.com/repos/ItsKrovy/life-app/releases/assets/123")
                .unwrap()
        ));
        for bad in [
            "https://api.github.com/repos/other/life-app/releases/assets/123",
            "https://api.github.com/repos/its-adiya/life-app/releases/assets/123/extra",
            "https://api.github.com/repos/its-adiya/life-app/releases/assets/123?token=abc",
            "https://evil.test/a.exe",
            "https://api.github.com/repos/other/repo/releases/assets/1",
            "https://api.github.com/repos/adiyakhuu67/life-app/releases/assets/1?token=abc",
            "https://api.github.com:443/repos/adiyakhuu67/life-app/releases/assets/../../other",
        ] {
            assert!(!is_release_asset(&url::Url::parse(bad).unwrap()));
        }
    }
}
