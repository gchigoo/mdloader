//! Typed TipTap node representation produced by the parser.
//!
//! Using plain structs (instead of `serde_json::Value`) avoids allocating a map per node and
//! serialises straight to JSON, which is several times faster on large documents.

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PmNode {
    #[serde(rename = "type")]
    pub ty: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attrs: Option<Attrs>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub content: Vec<PmNode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub marks: Vec<PmMark>,
}

impl PmNode {
    pub fn new(ty: &'static str) -> Self {
        Self {
            ty,
            attrs: None,
            content: Vec::new(),
            text: None,
            marks: Vec::new(),
        }
    }

    pub fn with_attrs(mut self, attrs: Attrs) -> Self {
        self.attrs = Some(attrs);
        self
    }

    pub fn with_content(mut self, content: Vec<PmNode>) -> Self {
        self.content = content;
        self
    }

    pub fn text(text: String, marks: Vec<PmMark>) -> Self {
        Self {
            ty: "text",
            attrs: None,
            content: Vec::new(),
            text: Some(text),
            marks,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(untagged)]
pub enum Attrs {
    Heading {
        level: u8,
    },
    CodeBlock {
        language: Option<String>,
    },
    Alert {
        #[serde(rename = "alertType")]
        alert_type: &'static str,
        title: Option<String>,
    },
    OrderedList {
        start: usize,
    },
    TaskItem {
        checked: bool,
    },
    Cell {
        colspan: u32,
        rowspan: u32,
        #[serde(rename = "textAlign")]
        text_align: Option<&'static str>,
    },
    Image {
        src: String,
        #[serde(rename = "rawSrc")]
        raw_src: String,
        alt: String,
        title: Option<String>,
    },
    Math {
        latex: String,
    },
    RawBlock {
        kind: &'static str,
        src: String,
    },
    RawInline {
        src: String,
    },
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PmMark {
    #[serde(rename = "type")]
    pub ty: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attrs: Option<LinkAttrs>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct LinkAttrs {
    pub href: String,
    pub title: Option<String>,
}
