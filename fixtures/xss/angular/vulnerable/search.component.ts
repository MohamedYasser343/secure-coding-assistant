import { Component } from "@angular/core";
import { ActivatedRoute } from "@angular/router";
import { DomSanitizer, type SafeHtml } from "@angular/platform-browser";

@Component({ selector: "app-search", template: '<span [innerHTML]="term"></span>' })
export class SearchComponent {
  term: SafeHtml = "";

  constructor(
    private readonly route: ActivatedRoute,
    private readonly sanitizer: DomSanitizer,
  ) {}

  ngOnInit() {
    const query: string = this.route.snapshot.queryParams.q;
    this.term = this.sanitizer.bypassSecurityTrustHtml(query);
  }
}
