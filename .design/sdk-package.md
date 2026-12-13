# SDK distribution
Status: HTTP capability contract implemented; package entries planned.

File reads are mandatory. `Health.backendCapabilities` describes optional HTTP operations, not iframe messages or authorization. An absent object preserves the original Node paths; an explicit object enables only keys set to true (`backendSupports` in core). Defaulting missing keys to true would send requests to endpoints a smaller backend never implemented. Servers must still enforce access themselves.
